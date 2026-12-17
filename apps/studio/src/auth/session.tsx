import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useLocation } from "react-router";
import { isApiError } from "../api/client";
import { api } from "../api/endpoints";
import { useI18n } from "../i18n";
import { Notice, Spinner } from "../ui/misc";

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => api.me({ allowUnauthorized: true }),
    retry: (count, error) => !isApiError(error) && count < 2,
    staleTime: 60_000,
  });
}

/** A path inside the Studio to return to after signing in; anything else becomes `/`. */
export function safeReturnTo(value: string | null | undefined): string {
  if (!value?.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return "/";
  return value;
}

/** Starts the sign-in with one provider of `GET /auth/providers`. */
export function signInUrl(providerId: string, returnTo: string): string {
  return `/auth/${encodeURIComponent(providerId)}/start?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`;
}

/** The sign-in page, which offers every provider, returning to `returnTo` afterwards. */
export function signInPage(returnTo: string): string {
  return `/sign-in?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`;
}

/** Shows its children to a signed-in person; sends everyone else to the sign-in page. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe();
  const location = useLocation();
  const { t } = useI18n();
  if (me.isPending) return <Spinner label={t.common.loading} className="m-8" />;
  if (me.isError) {
    if (isApiError(me.error, "unauthorized")) {
      window.location.replace(signInPage(location.pathname + location.search));
      return null;
    }
    return (
      <Notice tone="danger" className="m-8">
        {t.common.loadFailed}
      </Notice>
    );
  }
  return children;
}
