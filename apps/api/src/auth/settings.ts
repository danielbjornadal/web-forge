import type { JWTVerifyGetKey } from "jose";

/** The Google OAuth client of the Studio and the endpoints of Google's OpenID provider. */
export type GoogleSettings = {
  clientId: string;
  clientSecret: string;
  /** The redirect URI registered on the client: `<Studio>/auth/google/callback`. */
  redirectUri: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  /** Keys that verify ID tokens; the keys at `jwksUri` when absent. */
  keys?: JWTVerifyGetKey;
  /** HTTP client of the token endpoint; the global `fetch` when absent. */
  fetch?: typeof fetch;
};

/** How people sign in to the Studio and how their sessions are checked. */
export type AuthSettings = {
  /** Signs the short-lived sign-in state cookie. */
  sessionSecret: string;
  /** Lowercase addresses whose sessions act as platform admins. */
  platformAdminEmails: readonly string[];
  /** `/auth/dev-login`: sign-in by address alone, for development without a Google client. */
  devLogin: boolean;
  /** Marks cookies `Secure`. */
  secureCookies: boolean;
  /** The only `Origin` a state-changing request with the session cookie may carry. */
  studioOrigin: string;
  /** Unset, `/auth/google/*` answers `auth_not_configured`. */
  google: GoogleSettings | null;
};
