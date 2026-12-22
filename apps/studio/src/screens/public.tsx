import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { isApiError } from "../api/client";
import { api } from "../api/endpoints";
import { safeReturnTo, signInPage, signInUrl, useMe } from "../auth/session";
import { useI18n } from "../i18n";
import { formatDateTime } from "../i18n/format";
import { Button } from "../ui/button";
import { Notice, Spinner } from "../ui/misc";

const DevSignIn = import.meta.env.DEV ? lazy(() => import("../auth/dev-sign-in")) : null;

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-line bg-white p-8 shadow-sm">
        {children}
      </div>
    </div>
  );
}

function Wordmark() {
  return <p className="mb-6 text-sm font-semibold tracking-wide text-brand">Web Forge Studio</p>;
}

function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" className="size-5">
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
      />
    </svg>
  );
}

function ProviderButtons({ returnTo }: { returnTo: string }) {
  const { t } = useI18n();
  const providers = useQuery({
    queryKey: ["auth-providers"],
    queryFn: () => api.authProviders(),
    staleTime: Number.POSITIVE_INFINITY,
  });
  if (providers.isPending) return <Spinner label={t.common.loading} className="mt-8" />;
  if (providers.isError)
    return (
      <Notice tone="danger" className="mt-8">
        {t.common.loadFailed}
      </Notice>
    );
  if (providers.data.providers.length === 0)
    return (
      <Notice tone="warn" className="mt-8">
        {t.signIn.noProviders}
      </Notice>
    );
  return (
    <div className="mt-8 space-y-3">
      {providers.data.providers.map((provider) => (
        <Button
          key={provider.id}
          variant="secondary"
          className="h-11 w-full"
          icon={provider.id === "google" ? <GoogleMark /> : undefined}
          onClick={() => window.location.assign(signInUrl(provider.id, returnTo))}
        >
          {provider.id === "google" ? t.signIn.google : t.signIn.with(provider.name)}
        </Button>
      ))}
    </div>
  );
}

export function SignInScreen() {
  const { t } = useI18n();
  const [search] = useSearchParams();
  const returnTo = safeReturnTo(search.get("returnTo"));
  return (
    <Centered>
      <Wordmark />
      <h1 className="text-2xl font-semibold tracking-tight">{t.signIn.title}</h1>
      <p className="mt-2 text-sm text-ink-soft">{t.signIn.tagline}</p>
      <ProviderButtons returnTo={returnTo} />
      {search.get("error") && (
        <Notice tone="danger" className="mt-4">
          {t.signIn.failed}
        </Notice>
      )}
      {DevSignIn && (
        <Suspense fallback={null}>
          <DevSignIn returnTo={returnTo} />
        </Suspense>
      )}
    </Centered>
  );
}

function SignInFirst({ returnTo, text }: { returnTo: string; text: string }) {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-soft">{text}</p>
      <Button
        variant="primary"
        className="w-full"
        onClick={() => window.location.assign(signInPage(returnTo))}
      >
        {t.signIn.signIn}
      </Button>
    </div>
  );
}

function linkError(error: unknown, t: ReturnType<typeof useI18n>["t"]): string {
  if (isApiError(error, "claim_expired") || isApiError(error, "invite_expired"))
    return t.handover.expired;
  if (isApiError(error, "claim_used") || isApiError(error, "invite_used")) return t.handover.used;
  if (isApiError(error, "claim_email_mismatch") || isApiError(error, "invite_email_mismatch"))
    return t.handover.wrongEmail;
  if (isApiError(error, "not_found")) return t.handover.notFound;
  return t.common.somethingWrong;
}

/**
 * The token of a claim or invite link. Links carry it in the fragment, which no server or
 * proxy log sees, and the API takes it in the request's body; older links carry it in the path. The tab's session storage keeps it while
 * the person signs in, and the address bar shows `/claim` or `/invite` without it.
 */
function useLinkToken(kind: "claim" | "invite"): { token: string; forget: () => void } {
  const { token: fromPath } = useParams();
  const navigate = useNavigate();
  const key = `forge.${kind}-token`;
  const [token] = useState(() => {
    const found = window.location.hash.slice(1) || fromPath || sessionStorage.getItem(key) || "";
    if (found) sessionStorage.setItem(key, found);
    return found;
  });
  useEffect(() => {
    if (window.location.hash || fromPath) navigate(`/${kind}`, { replace: true });
  }, [kind, fromPath, navigate]);
  return { token, forget: () => sessionStorage.removeItem(key) };
}

/** `/claim#<token>`: an AI agent hands a site over to its owner. */
export function ClaimScreen() {
  const { token, forget } = useLinkToken("claim");
  const { t, locale } = useI18n();
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const signedIn = me.isSuccess;
  const claim = useQuery({
    queryKey: ["claim", token],
    queryFn: () => api.getClaim(token),
    enabled: signedIn,
    retry: false,
  });
  const redeem = useMutation({
    mutationFn: () => api.redeemClaim(token),
    onSuccess: async ({ siteId }) => {
      forget();
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      await queryClient.invalidateQueries({ queryKey: ["sites"] });
      navigate(`/sites/${encodeURIComponent(siteId)}`);
    },
  });
  const here = "/claim";
  return (
    <Centered>
      <Wordmark />
      <h1 className="text-2xl font-semibold tracking-tight">{t.handover.claimTitle}</h1>
      <div className="mt-4">
        {me.isPending ? (
          <Spinner label={t.common.loading} />
        ) : !signedIn ? (
          <SignInFirst returnTo={here} text={t.handover.signInToClaim} />
        ) : claim.isPending ? (
          <Spinner label={t.common.loading} />
        ) : claim.isError ? (
          <Notice tone="danger">{linkError(claim.error, t)}</Notice>
        ) : (
          <div className="space-y-4">
            <p>{t.handover.claimIntro(claim.data.site.name)}</p>
            <p className="text-sm text-ink-soft">
              {t.handover.validUntil(formatDateTime(claim.data.expiresAt, locale))}
            </p>
            {claim.data.emailRequired && !claim.data.emailMatches ? (
              <Notice tone="warn">{t.handover.wrongEmail}</Notice>
            ) : (
              <Button
                variant="primary"
                className="w-full"
                disabled={redeem.isPending}
                onClick={() => redeem.mutate()}
              >
                {t.handover.claim}
              </Button>
            )}
            {redeem.isError && <Notice tone="danger">{linkError(redeem.error, t)}</Notice>}
          </div>
        )}
      </div>
    </Centered>
  );
}

/** `/invite#<token>`: an owner invited someone to a site. */
export function InviteScreen() {
  const { token, forget } = useLinkToken("invite");
  const { t, locale } = useI18n();
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const signedIn = me.isSuccess;
  const invite = useQuery({
    queryKey: ["invite", token],
    queryFn: () => api.getInvite(token),
    enabled: signedIn,
    retry: false,
  });
  const accept = useMutation({
    mutationFn: () => api.acceptInvite(token),
    onSuccess: async ({ siteId }) => {
      forget();
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      await queryClient.invalidateQueries({ queryKey: ["sites"] });
      navigate(`/sites/${encodeURIComponent(siteId)}`);
    },
  });
  const here = "/invite";
  return (
    <Centered>
      <Wordmark />
      <h1 className="text-2xl font-semibold tracking-tight">{t.handover.inviteTitle}</h1>
      <div className="mt-4">
        {me.isPending ? (
          <Spinner label={t.common.loading} />
        ) : !signedIn ? (
          <SignInFirst returnTo={here} text={t.handover.signInToAccept} />
        ) : invite.isPending ? (
          <Spinner label={t.common.loading} />
        ) : invite.isError ? (
          <Notice tone="danger">{linkError(invite.error, t)}</Notice>
        ) : (
          <div className="space-y-4">
            <p>
              {t.handover.inviteIntro(
                invite.data.site.name,
                t.members.roleList(invite.data.roles.map((r) => t.members.roles[r])),
              )}
            </p>
            <p className="text-sm text-ink-soft">
              {t.handover.validUntil(formatDateTime(invite.data.expiresAt, locale))}
            </p>
            {!invite.data.emailMatches ? (
              <Notice tone="warn">{t.handover.wrongEmail}</Notice>
            ) : (
              <Button
                variant="primary"
                className="w-full"
                disabled={accept.isPending}
                onClick={() => accept.mutate()}
              >
                {t.handover.accept}
              </Button>
            )}
            {accept.isError && <Notice tone="danger">{linkError(accept.error, t)}</Notice>}
          </div>
        )}
      </div>
    </Centered>
  );
}

export function NotFoundScreen() {
  const { t } = useI18n();
  return (
    <Centered>
      <Wordmark />
      <h1 className="text-2xl font-semibold tracking-tight">{t.notFound.title}</h1>
      <p className="mt-2 text-sm text-ink-soft">{t.notFound.text}</p>
      <Link to="/" className="mt-6 inline-block text-sm font-medium text-brand hover:underline">
        {t.notFound.home}
      </Link>
    </Centered>
  );
}
