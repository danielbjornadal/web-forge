import type { JWTVerifyGetKey } from "jose";

/** The sign-in methods of the Studio: Google, and one OpenID provider configured by its issuer. */
export type ProviderId = "google" | "oidc";

export type OidcEndpoints = {
  /** The `iss` values an ID token may carry. */
  issuers: readonly string[];
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  /** Asked for the address when the ID token carries none. */
  userinfoEndpoint: string | null;
};

/** An OAuth client of the Studio at an OpenID provider. */
export type ProviderSettings = {
  id: ProviderId;
  /** Shown on the sign-in button and on failure pages. */
  name: string;
  clientId: string;
  clientSecret: string;
  /** The redirect URI registered on the client: `<Studio>/auth/<id>/callback`. */
  redirectUri: string;
  /** The `scope` of the authorization request; contains `openid`. */
  scopes: string;
  /** Refuses an address the provider does not mark `email_verified`. */
  requireVerifiedEmail: boolean;
  /** Fixed endpoints, or the issuer whose discovery document names them and the exact `iss`. */
  endpoints: OidcEndpoints | { discover: string };
  /** Further parameters of the authorization request, such as Google's `prompt`. */
  authorizationParams?: Record<string, string>;
  /** Keys that verify ID tokens; the keys at the endpoints' `jwksUri` when absent. */
  keys?: JWTVerifyGetKey;
  /** HTTP client of the discovery, token and userinfo endpoints; the global `fetch` when absent. */
  fetch?: typeof fetch;
};

/** How people sign in to the Studio and how their sessions are checked. */
export type AuthSettings = {
  /** Signs the short-lived sign-in state cookie. */
  sessionSecret: string;
  /** Lowercase addresses whose sessions act as platform admins. */
  platformAdminEmails: readonly string[];
  /** `/auth/dev-login`: sign-in by address alone, for development without a provider. */
  devLogin: boolean;
  /** Marks cookies `Secure` and prefixes their names with `__Host-`. */
  secureCookies: boolean;
  /** The only `Origin` a state-changing request with the session cookie may carry. */
  studioOrigin: string;
  /** The configured providers, in the order the sign-in page shows them. */
  providers: readonly ProviderSettings[];
};

/**
 * The name a cookie is sent under. Browsers keep a `__Host-` cookie only when this host set
 * it over HTTPS for every path, so no other host of the same domain can plant one.
 */
export const cookieName = (auth: Pick<AuthSettings, "secureCookies">, name: string) =>
  auth.secureCookies ? `__Host-${name}` : name;
