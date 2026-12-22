import { timingSafeEqual } from "node:crypto";
import type { User } from "@forge/db";
import { type Context, Hono } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import {
  checkStudioRequest,
  clearSessionCookie,
  sessionCookie,
  setSessionCookie,
} from "../auth/middleware";
import { newSignInRequest, oidcClient, SignInError, type SignInRequest } from "../auth/oidc";
import { AccountConflictError, createSession, deleteSession, upsertUser } from "../auth/sessions";
import { type AuthSettings, cookieName, type ProviderId } from "../auth/settings";
import type { AppEnv } from "../env";
import { AppError } from "../errors";
import { recordAudit } from "../services/audit";
import type { ServiceDeps } from "../services/deps";

/** Carries one sign-in attempt from `/auth/<provider>/start` to the callback; its name before `cookieName`. */
const STATE_COOKIE = "forge_oidc";
const STATE_TTL_S = 600;

/** Every sign-in route; a provider that is not configured answers `auth_not_configured`. */
const providerIds: readonly ProviderId[] = ["google", "oidc"];

const pendingSchema = z.object({
  provider: z.string(),
  state: z.string(),
  nonce: z.string(),
  codeVerifier: z.string(),
  returnTo: z.string(),
  exp: z.number(),
});

type Pending = SignInRequest & { returnTo: string };

/**
 * `returnTo` when it is a path on this origin, else `/`. Refuses `//host` and `/\host`,
 * which browsers read as another host, and control characters, which they strip.
 */
function safeReturnTo(value: string | undefined): string {
  if (!value || value.length > 2048 || !value.startsWith("/") || value.startsWith("//")) return "/";
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (ch === "\\" || code < 0x20 || code === 0x7f) return "/";
  }
  return value;
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** A small page for a failed sign-in, with a way back to the sign-in screen. */
function failurePage(c: Context<AppEnv>, status: ContentfulStatusCode, message: string) {
  c.header("cache-control", "no-store");
  c.header(
    "content-security-policy",
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  );
  return c.html(
    `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sign-in failed</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5;color:#1f2937}a{color:#1d4ed8}</style></head>
<body><h1>Sign-in failed</h1><p>${escapeHtml(message)}</p><p><a href="/sign-in">Back to sign-in</a></p></body>
</html>`,
    status,
  );
}

function notConfigured(c: Context<AppEnv>) {
  if (c.req.header("accept")?.includes("text/html"))
    return failurePage(c, 503, "This way of signing in is not set up on this server.");
  throw new AppError("auth_not_configured", "This sign-in method is not configured");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function sameString(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** People sign in to the Studio here: with the configured providers, or by address in development. */
export function authRoutes(deps: ServiceDeps, auth: AuthSettings) {
  const clients = new Map(
    auth.providers.map((provider) => [provider.id, { provider, client: oidcClient(provider) }]),
  );
  const stateCookieName = cookieName(auth, STATE_COOKIE);
  const stateCookie = {
    httpOnly: true,
    sameSite: "Lax",
    secure: auth.secureCookies,
    path: "/",
  } as const;

  async function startSession(
    c: Context<AppEnv>,
    user: User,
    method: ProviderId | "dev",
    returnTo: string,
  ) {
    const now = deps.clock.now();
    const previous = sessionCookie(c, auth);
    const email = user.email.toLowerCase();
    const session = await deps.db.transaction(async (tx) => {
      if (previous) await deleteSession(tx, previous);
      const created = await createSession(tx, user.id, now);
      await recordAudit(tx, {
        actor: {
          kind: "user",
          userId: user.id,
          email,
          isPlatformAdmin: auth.platformAdminEmails.includes(email),
        },
        action: "user.sign_in",
        details: { method },
      });
      return created;
    });
    setSessionCookie(c, auth, session.token, session.expiresAt, now);
    c.header("cache-control", "no-store");
    return c.redirect(returnTo, 302);
  }

  const app = new Hono<AppEnv>();

  app.get("/providers", (c) => {
    c.header("cache-control", "no-store");
    return c.json({ providers: auth.providers.map(({ id, name }) => ({ id, name })) });
  });

  for (const id of providerIds) {
    app.get(`/${id}/start`, async (c) => {
      const entry = clients.get(id);
      if (!entry) return notConfigured(c);
      const request = newSignInRequest();
      let location: string;
      try {
        location = await entry.client.authorizationUrl(request);
      } catch (error) {
        if (!(error instanceof SignInError)) throw error;
        c.get("logger").warn({ reason: error.reason, detail: error.message }, "Sign-in refused");
        return failurePage(c, 502, `${entry.provider.name} could not be reached. Try again.`);
      }
      const exp = Math.floor(deps.clock.now().getTime() / 1000) + STATE_TTL_S;
      const pending = {
        provider: id,
        ...request,
        returnTo: safeReturnTo(c.req.query("returnTo")),
        exp,
      };
      await setSignedCookie(
        c,
        stateCookieName,
        Buffer.from(JSON.stringify(pending)).toString("base64url"),
        auth.sessionSecret,
        { ...stateCookie, maxAge: STATE_TTL_S },
      );
      c.header("cache-control", "no-store");
      return c.redirect(location, 302);
    });

    app.get(`/${id}/callback`, async (c) => {
      const entry = clients.get(id);
      if (!entry) return notConfigured(c);
      const { provider, client } = entry;
      const log = c.get("logger");
      const raw = await getSignedCookie(c, auth.sessionSecret, stateCookieName);
      deleteCookie(c, stateCookieName, stateCookie);
      let pending: Pending | null = null;
      if (typeof raw === "string") {
        const parsed = pendingSchema.safeParse(parseJson(Buffer.from(raw, "base64url").toString()));
        if (
          parsed.success &&
          parsed.data.provider === id &&
          parsed.data.exp * 1000 > deps.clock.now().getTime()
        )
          pending = parsed.data;
      }
      if (!pending)
        return failurePage(
          c,
          400,
          "The sign-in took too long or was started in another browser. Try again.",
        );
      if (c.req.query("error"))
        return failurePage(c, 400, `${provider.name} did not sign you in. Try again.`);
      const state = c.req.query("state");
      const code = c.req.query("code");
      if (!state || !code || !sameString(state, pending.state)) {
        log.warn({ reason: "state_mismatch" }, "Sign-in refused");
        return failurePage(c, 400, "The sign-in could not be verified. Try again.");
      }

      let identity: Awaited<ReturnType<typeof client.identify>>;
      try {
        identity = await client.identify(code, pending, deps.clock.now());
      } catch (error) {
        if (!(error instanceof SignInError)) throw error;
        log.warn({ reason: error.reason, detail: error.message }, "Sign-in refused");
        if (error.reason === "email_not_verified")
          return failurePage(
            c,
            403,
            `Your ${provider.name} account's e-mail address is not verified.`,
          );
        if (error.reason === "email_missing")
          return failurePage(c, 403, `Your ${provider.name} account has no e-mail address.`);
        if (error.reason === "token_exchange_failed" || error.reason === "provider_unavailable")
          return failurePage(c, 502, `${provider.name} could not be reached. Try again.`);
        return failurePage(c, 400, "The sign-in could not be verified. Try again.");
      }

      try {
        const user = await upsertUser(deps.db, id, identity);
        return await startSession(c, user, id, pending.returnTo);
      } catch (error) {
        if (!(error instanceof AccountConflictError)) throw error;
        log.warn({ reason: "account_conflict" }, "Sign-in refused");
        return failurePage(
          c,
          403,
          "This e-mail address belongs to another account. Sign in the way you signed in before.",
        );
      }
    });
  }

  if (auth.devLogin)
    app.get("/dev-login", async (c) => {
      const email = z.email().max(254).safeParse(c.req.query("email")?.trim().toLowerCase());
      if (!email.success) return failurePage(c, 400, "Give an e-mail address: ?email=<address>.");
      const name = c.req.query("name")?.trim().slice(0, 200) || email.data.split("@")[0] || null;
      try {
        const user = await upsertUser(deps.db, "dev", {
          sub: email.data,
          email: email.data,
          name,
          picture: null,
        });
        return await startSession(c, user, "dev", safeReturnTo(c.req.query("returnTo")));
      } catch (error) {
        if (!(error instanceof AccountConflictError)) throw error;
        return failurePage(
          c,
          403,
          "This e-mail address belongs to an account that signs in with a provider.",
        );
      }
    });

  app.post("/logout", async (c) => {
    const token = sessionCookie(c, auth);
    if (token) {
      checkStudioRequest(c, auth);
      await deleteSession(deps.db, token);
    }
    clearSessionCookie(c, auth);
    return c.body(null, 204);
  });

  return app;
}
