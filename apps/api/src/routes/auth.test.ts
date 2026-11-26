import { createHash, createHmac } from "node:crypto";
import { createDb, users } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { pino } from "pino";
import { afterAll, beforeAll, expect, it } from "vitest";
import { apiTestDatabaseUrl, testAuth, testServices } from "../../test/support";
import { type App, createApp } from "../app";
import type { GoogleSettings } from "../auth/settings";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
const clientId = "studio-client";
const tokenEndpoint = "https://oauth.test/token";

let app: App;
let privateKey: CryptoKey;
/** What the fake token endpoint answers, and the PKCE challenge it expects the verifier of. */
const tokenEndpointState = { idToken: "", challenge: "" };

const fakeTokenEndpoint: typeof fetch = async (_url, init) => {
  const form = new URLSearchParams(String(init?.body));
  const challenge = createHash("sha256")
    .update(form.get("code_verifier") ?? "")
    .digest("base64url");
  if (
    form.get("client_secret") !== "studio-secret" ||
    form.get("code") !== "auth-code" ||
    challenge !== tokenEndpointState.challenge
  )
    return Response.json({ error: "invalid_grant" }, { status: 400 });
  return Response.json({ id_token: tokenEndpointState.idToken, token_type: "Bearer" });
};

beforeAll(async () => {
  await truncateAll(db);
  await db.insert(users).values({ googleSub: "someone-else", email: "taken@example.com" });
  const keys = await generateKeyPair("RS256");
  privateKey = keys.privateKey;
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: "test-key", alg: "RS256" };
  const google: GoogleSettings = {
    clientId,
    clientSecret: "studio-secret",
    redirectUri: "http://studio.localhost:5173/auth/google/callback",
    authorizationEndpoint: "https://accounts.test/auth",
    tokenEndpoint,
    jwksUri: "https://accounts.test/certs",
    keys: createLocalJWKSet({ keys: [jwk] }),
    fetch: fakeTokenEndpoint,
  };
  app = createApp({
    logger: pino({ level: "silent" }),
    readiness: {},
    services: testServices(db),
    auth: testAuth({ google }),
  });
});
afterAll(() => close());

type Row = {
  name: string;
  returnTo?: string;
  email?: string;
  state?: string;
  claims?: JWTPayload;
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

let signIns = 0;

it.each<Row>([
  { name: "a valid sign-in", status: 302, location: "/sites/abc/edit?tab=1" },
  { name: "a state mismatch", state: "forged", status: 400 },
  { name: "a nonce mismatch", claims: { nonce: "replayed" }, status: 400 },
  { name: "a token for another client", audience: "other-client", status: 400 },
  { name: "an expired token", expired: true, status: 400 },
  { name: "an unverified address", claims: { email_verified: false }, status: 403 },
  { name: "returnTo of another host", returnTo: "//evil.example", status: 302, location: "/" },
  { name: "returnTo with a backslash", returnTo: "/\\evil.example", status: 302, location: "/" },
  { name: "an address of another account", email: "taken@example.com", status: 403 },
  { name: "a signed state cookie that is not JSON", signedState: "{not json", status: 400 },
])("Google callback: $name -> $status", async (row) => {
  const n = ++signIns;
  const email = row.email ?? `person-${n}@example.com`;
  const start = await app.request(
    `/auth/google/start?returnTo=${encodeURIComponent(row.returnTo ?? "/sites/abc/edit?tab=1")}`,
  );
  expect(start.status).toBe(302);
  const authorization = new URL(start.headers.get("location") ?? "");
  const state = authorization.searchParams.get("state") ?? "";
  tokenEndpointState.challenge = authorization.searchParams.get("code_challenge") ?? "";
  const stateCookie = start.headers.getSetCookie()[0]?.split(";")[0] ?? "";

  const now = Math.floor(Date.now() / 1000);
  tokenEndpointState.idToken = await new SignJWT({
    email,
    email_verified: true,
    name: `Person ${n}`,
    nonce: authorization.searchParams.get("nonce") ?? "",
    ...row.claims,
  })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer("https://accounts.google.com")
    .setSubject(`google-${n}`)
    .setAudience(row.audience ?? clientId)
    .setIssuedAt(row.expired ? now - 7200 : now)
    .setExpirationTime(row.expired ? now - 3600 : now + 300)
    .sign(privateKey);

  const callback = await app.request(
    `/auth/google/callback?code=auth-code&state=${encodeURIComponent(row.state ?? state)}`,
    {
      headers: {
        cookie:
          row.signedState === undefined ? stateCookie : signedCookie("forge_oidc", row.signedState),
      },
    },
  );
  expect(callback.status).toBe(row.status);
  const session = callback.headers.getSetCookie().find((c) => c.startsWith("forge_session="));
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
