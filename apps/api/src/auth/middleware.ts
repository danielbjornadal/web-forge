import type { Database } from "@forge/db";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../env";
import { AppError } from "../errors";
import type { Clock } from "../services/deps";
import { authenticateApiKey } from "./api-keys";
import { authenticateSession, SESSION_COOKIE } from "./sessions";
import { type AuthSettings, cookieName } from "./settings";

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);

export const sessionCookie = (c: Context<AppEnv>, auth: AuthSettings) =>
  getCookie(c, cookieName(auth, SESSION_COOKIE));

export function setSessionCookie(
  c: Context<AppEnv>,
  auth: AuthSettings,
  token: string,
  expiresAt: Date,
  now: Date,
): void {
  setCookie(c, cookieName(auth, SESSION_COOKIE), token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: auth.secureCookies,
    path: "/",
    maxAge: Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000)),
  });
}

export function clearSessionCookie(c: Context<AppEnv>, auth: AuthSettings): void {
  deleteCookie(c, cookieName(auth, SESSION_COOKIE), { path: "/", secure: auth.secureCookies });
}

/**
 * Refuses a state-changing request that rides on the session cookie unless it comes from
 * the Studio: it carries `X-Forge-Studio: 1`, which a cross-site form cannot send, and an
 * `Origin`, when present, of the Studio.
 */
export function checkStudioRequest(c: Context<AppEnv>, auth: AuthSettings): void {
  if (safeMethods.has(c.req.method)) return;
  const origin = c.req.header("origin");
  if (
    c.req.header("x-forge-studio") !== "1" ||
    (origin !== undefined && origin !== auth.studioOrigin)
  )
    throw new AppError("csrf_refused", "The request did not come from the Studio");
}

/**
 * Sets `principal` from `Authorization: Bearer <API key>` or, without that header, from
 * the Studio's session cookie, renewing the cookie along with the session.
 */
export function authenticate(db: Database, clock: Clock, auth: AuthSettings) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const authorization = c.req.header("authorization");
    if (authorization) {
      const match = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(authorization);
      if (!match?.[1])
        throw new AppError("unauthorized", "Send an API key as Authorization: Bearer <key>");
      const principal = await authenticateApiKey(db, match[1], clock.now());
      if (!principal) throw new AppError("unauthorized", "The API key is invalid or revoked");
      c.set("principal", principal);
      return next();
    }

    const token = sessionCookie(c, auth);
    if (!token)
      throw new AppError(
        "unauthorized",
        "Sign in to the Studio, or send an API key as Authorization: Bearer <key>",
      );
    const now = clock.now();
    const session = await authenticateSession(db, token, now, auth.platformAdminEmails);
    if (!session) {
      clearSessionCookie(c, auth);
      throw new AppError("unauthorized", "The session has expired; sign in again");
    }
    checkStudioRequest(c, auth);
    if (session.renewed) setSessionCookie(c, auth, token, session.expiresAt, now);
    c.set("principal", session.principal);
    return next();
  });
}
