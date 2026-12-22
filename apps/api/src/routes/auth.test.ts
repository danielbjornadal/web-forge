import { createHash, createHmac } from "node:crypto";
import { createDb, users } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { pino } from "pino";
import { afterAll, beforeAll, expect, it } from "vitest";
import { apiTestDatabaseUrl, testAuth, testServices } from "../../test/support";
import { type App, createApp } from "../app";
import type { ProviderSettings } from "../auth/settings";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
const clientId = "studio-client";
const idpIssuer = "https://idp.test";
/** The issuer the discovery document and the ID tokens name: with the slash OIDC_ISSUER lacks. */
const idpIss = `${idpIssuer}/`;

type AppName = "google" | "oidc" | "oidcLax";
const apps = {} as Record<AppName, App>;
let privateKey: CryptoKey;
/** What the fake provider answers, and the PKCE challenge it expects the verifier of. */
const provider = { idToken: "", challenge: "", userinfo: {} as Record<string, unknown> };

/** The token endpoints of both providers, and the discovery document and userinfo of `idp.test`. */
const fakeProvider: typeof fetch = async (url, init) => {
  const href = String(url);
  if (href === `${idpIssuer}/.well-known/openid-configuration`)
    return Response.json({
      issuer: idpIss,
      authorization_endpoint: `${idpIssuer}/authorize`,
      token_endpoint: `${idpIssuer}/token`,
      jwks_uri: `${idpIssuer}/jwks`,
      userinfo_endpoint: `${idpIssuer}/userinfo`,
    });
  if (href === `${idpIssuer}/userinfo`) {
    const authorization = new Headers(init?.headers).get("authorization");
    if (authorization !== "Bearer access-token") return new Response(null, { status: 401 });
    return Response.json(provider.userinfo);
  }
  const form = new URLSearchParams(String(init?.body));
  const challenge = createHash("sha256")
    .update(form.get("code_verifier") ?? "")
    .digest("base64url");
  if (
    form.get("client_secret") !== "studio-secret" ||
    form.get("code") !== "auth-code" ||
    challenge !== provider.challenge
  )
    return Response.json({ error: "invalid_grant" }, { status: 400 });
  return Response.json({
    id_token: provider.idToken,
    access_token: "access-token",
    token_type: "Bearer",
  });
};

beforeAll(async () => {
  await truncateAll(db);
  await db
    .insert(users)
    .values({ provider: "google", subject: "someone-else", email: "taken@example.com" });
  const keys = await generateKeyPair("RS256");
  privateKey = keys.privateKey;
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: "test-key", alg: "RS256" };
  const common = {
    clientId,
    clientSecret: "studio-secret",
    scopes: "openid email profile",
    keys: createLocalJWKSet({ keys: [jwk] }),
    fetch: fakeProvider,
  };
  const google: ProviderSettings = {
    ...common,
    id: "google",
    name: "Google",
    redirectUri: "http://studio.localhost:5173/auth/google/callback",
    requireVerifiedEmail: true,
    endpoints: {
      issuers: ["https://accounts.google.com"],
      authorizationEndpoint: "https://accounts.test/auth",
      tokenEndpoint: "https://oauth.test/token",
      jwksUri: "https://accounts.test/certs",
      userinfoEndpoint: null,
    },
  };
  const oidc: ProviderSettings = {
    ...common,
    id: "oidc",
    name: "Identity server",
    redirectUri: "http://studio.localhost:5173/auth/oidc/callback",
    requireVerifiedEmail: true,
    endpoints: { discover: idpIssuer },
  };
  const appWith = (providers: ProviderSettings[]) =>
    createApp({
      logger: pino({ level: "silent" }),
      readiness: {},
      services: testServices(db),
      auth: testAuth({ providers }),
    });
  apps.google = appWith([google]);
  apps.oidc = appWith([oidc]);
  apps.oidcLax = appWith([{ ...oidc, requireVerifiedEmail: false }]);
});
afterAll(() => close());

type Row = {
  name: string;
  app: AppName;
  returnTo?: string;
  email?: string;
  state?: string;
  /** Claims of the ID token on top of the defaults; `undefined` leaves one out. */
  claims?: JWTPayload;
  /** The userinfo answer on top of the defaults. */
  userinfo?: Record<string, unknown>;
  audience?: string;
  expired?: boolean;
  /** A state cookie with this content, signed with the session secret, instead of the real one. */
  signedState?: string;
  status: number;
  location?: string;
};

/** A cookie value signed the way `setSignedCookie` signs it. */
function signedCookie(name: string, content: string): string {
  const value = Buffer.from(content).toString("base64url");
  const signature = createHmac("sha256", testAuth().sessionSecret).update(value).digest("base64");
  return `${name}=${encodeURIComponent(`${value}.${signature}`)}`;
}

const noAddress = { email: undefined, email_verified: undefined, name: undefined };

let signIns = 0;

it.each<Row>([
  { name: "a valid sign-in", app: "google", status: 302, location: "/sites/abc/edit?tab=1" },
  { name: "a state mismatch", app: "google", state: "forged", status: 400 },
  { name: "a nonce mismatch", app: "google", claims: { nonce: "replayed" }, status: 400 },
  { name: "a token for another client", app: "google", audience: "other-client", status: 400 },
  { name: "an expired token", app: "google", expired: true, status: 400 },
  { name: "an unverified address", app: "google", claims: { email_verified: false }, status: 403 },
  {
    name: "returnTo of another host",
    app: "google",
    returnTo: "//evil.example",
    status: 302,
    location: "/",
  },
  {
    name: "returnTo with a backslash",
    app: "google",
    returnTo: "/\\evil.example",
    status: 302,
    location: "/",
  },
  { name: "an address of another account", app: "google", email: "taken@example.com", status: 403 },
  {
    name: "a signed state cookie that is not JSON",
    app: "google",
    signedState: "{not json",
    status: 400,
  },
  {
    name: "a sign-in from the ID token",
    app: "oidc",
    status: 302,
    location: "/sites/abc/edit?tab=1",
  },
  {
    name: "the address from userinfo",
    app: "oidc",
    claims: noAddress,
    status: 302,
    location: "/sites/abc/edit?tab=1",
  },
  {
    name: "userinfo of another subject",
    app: "oidc",
    claims: noAddress,
    userinfo: { sub: "someone" },
    status: 400,
  },
  { name: "an unverified address", app: "oidc", claims: { email_verified: false }, status: 403 },
  {
    name: "an address not marked verified where that is allowed",
    app: "oidcLax",
    claims: noAddress,
    userinfo: { email_verified: undefined },
    status: 302,
    location: "/sites/abc/edit?tab=1",
  },
  {
    name: "an address of another provider's account",
    app: "oidc",
    email: "taken@example.com",
    status: 403,
  },
])("$app callback: $name -> $status", async (row) => {
  const n = ++signIns;
  const route = row.app === "google" ? "google" : "oidc";
  const app = apps[row.app];
  const email = row.email ?? `person-${n}@example.com`;
  const subject = `${route}-${n}`;
  const start = await app.request(
    `/auth/${route}/start?returnTo=${encodeURIComponent(row.returnTo ?? "/sites/abc/edit?tab=1")}`,
  );
  expect(start.status).toBe(302);
  const authorization = new URL(start.headers.get("location") ?? "");
  const state = authorization.searchParams.get("state") ?? "";
  provider.challenge = authorization.searchParams.get("code_challenge") ?? "";
  const stateCookie = start.headers.getSetCookie()[0]?.split(";")[0] ?? "";

  const now = Math.floor(Date.now() / 1000);
  provider.idToken = await new SignJWT({
    email,
    email_verified: true,
    name: `Person ${n}`,
    nonce: authorization.searchParams.get("nonce") ?? "",
    ...row.claims,
  })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(route === "google" ? "https://accounts.google.com" : idpIss)
    .setSubject(subject)
    .setAudience(row.audience ?? clientId)
    .setIssuedAt(row.expired ? now - 7200 : now)
    .setExpirationTime(row.expired ? now - 3600 : now + 300)
    .sign(privateKey);
  provider.userinfo = JSON.parse(
    JSON.stringify({
      sub: subject,
      email,
      email_verified: true,
      name: `Person ${n}`,
      ...row.userinfo,
    }),
  );

  const callback = await app.request(
    `/auth/${route}/callback?code=auth-code&state=${encodeURIComponent(row.state ?? state)}`,
    {
      headers: {
        cookie:
          row.signedState === undefined
            ? stateCookie
            : signedCookie("__Host-forge_oidc", row.signedState),
      },
    },
  );
  expect(callback.status).toBe(row.status);
  const session = callback.headers
    .getSetCookie()
    .find((c) => c.startsWith("__Host-forge_session="));
  if (row.status !== 302) {
    expect(session).toBeUndefined();
    expect(callback.headers.get("content-type")).toMatch(/^text\/html/);
    return;
  }
  expect(callback.headers.get("location")).toBe(row.location);
  expect(session).toMatch(/; HttpOnly/);
  expect(session).toMatch(/; Secure/);
  expect(session).toMatch(/; SameSite=Lax/);
  const me = await app.request("/v1/me", {
    headers: { cookie: session?.split(";")[0] ?? "" },
  });
  expect(await me.json()).toMatchObject({ user: { email, name: `Person ${n}` } });
});
