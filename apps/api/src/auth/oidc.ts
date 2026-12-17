import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import type { OidcEndpoints, ProviderSettings } from "./settings";

/** Google's OpenID provider. */
export const googleEndpoints: OidcEndpoints = {
  issuers: ["https://accounts.google.com", "accounts.google.com"],
  authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenEndpoint: "https://oauth2.googleapis.com/token",
  jwksUri: "https://www.googleapis.com/oauth2/v3/certs",
  userinfoEndpoint: "https://openidconnect.googleapis.com/v1/userinfo",
};

const HTTP_TIMEOUT_MS = 10_000;
/** Allowed difference between our clock and the provider's when checking `exp` and `iat`. */
const CLOCK_TOLERANCE_S = 60;

/** What one sign-in attempt carries from the start to the callback. */
export type SignInRequest = { state: string; nonce: string; codeVerifier: string };

export type Identity = {
  sub: string;
  /** Lowercase. */
  email: string;
  name: string | null;
  picture: string | null;
};

export type SignInFailure =
  | "provider_unavailable"
  | "token_exchange_failed"
  | "invalid_id_token"
  | "nonce_mismatch"
  | "email_missing"
  | "email_not_verified";

export class SignInError extends Error {
  constructor(
    readonly reason: SignInFailure,
    message: string,
  ) {
    super(message);
    this.name = "SignInError";
  }
}

const random = () => randomBytes(32).toString("base64url");

export function newSignInRequest(): SignInRequest {
  return { state: random(), nonce: random(), codeVerifier: random() };
}

const optionalString = (value: unknown) =>
  typeof value === "string" && value !== "" ? value : null;

/** A picture the Studio may show: an https URL. */
const pictureUrl = (value: unknown) => {
  const url = optionalString(value);
  return url?.startsWith("https://") ? url : null;
};

const trimSlash = (url: string) => url.replace(/\/+$/, "");

/**
 * The endpoints of the issuer's discovery document, which must name the issuer itself; its
 * `issuer`, exactly as written, is the one `iss` an ID token may carry.
 */
function readDiscovery(document: Record<string, unknown>, issuer: string): OidcEndpoints {
  const url = (key: string, required: boolean) => {
    const value = document[key];
    if (typeof value === "string" && /^https:\/\//.test(value)) return value;
    if (!required && value === undefined) return null;
    throw new Error(`The discovery document's ${key} is missing or not an https URL`);
  };
  if (typeof document.issuer !== "string" || trimSlash(document.issuer) !== trimSlash(issuer))
    throw new Error("The discovery document names another issuer");
  return {
    issuers: [document.issuer],
    authorizationEndpoint: url("authorization_endpoint", true) as string,
    tokenEndpoint: url("token_endpoint", true) as string,
    jwksUri: url("jwks_uri", true) as string,
    userinfoEndpoint: url("userinfo_endpoint", false),
  };
}

/**
 * The OpenID Connect authorization code flow with PKCE against one provider: the URL that
 * starts it, and the identity behind the code the callback receives. A provider configured
 * by its issuer is discovered on first use, and again after a failed discovery, so the API
 * starts while the provider is down.
 */
export function oidcClient(settings: ProviderSettings) {
  const fetchFn = settings.fetch ?? fetch;
  let discovered: Promise<{ endpoints: OidcEndpoints; keys: JWTVerifyGetKey }> | null = null;

  async function getJson(url: string, init: RequestInit, failure: SignInFailure, what: string) {
    let response: Response;
    try {
      response = await fetchFn(url, {
        ...init,
        headers: { accept: "application/json", ...init.headers },
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
    } catch (error) {
      throw new SignInError(failure, `The ${what} failed: ${error}`);
    }
    if (!response.ok) throw new SignInError(failure, `The ${what} answered ${response.status}`);
    const body = (await response.json().catch(() => null)) as unknown;
    if (typeof body !== "object" || body === null || Array.isArray(body))
      throw new SignInError(failure, `The ${what} sent no JSON object`);
    return body as Record<string, unknown>;
  }

  async function discover() {
    const { endpoints } = settings;
    if (!("discover" in endpoints))
      return { endpoints, keys: settings.keys ?? createRemoteJWKSet(new URL(endpoints.jwksUri)) };
    const document = await getJson(
      `${trimSlash(endpoints.discover)}/.well-known/openid-configuration`,
      {},
      "provider_unavailable",
      "discovery document",
    );
    let found: OidcEndpoints;
    try {
      found = readDiscovery(document, endpoints.discover);
    } catch (error) {
      throw new SignInError("provider_unavailable", (error as Error).message);
    }
    return { endpoints: found, keys: settings.keys ?? createRemoteJWKSet(new URL(found.jwksUri)) };
  }

  function provider() {
    if (!discovered) {
      discovered = discover();
      discovered.catch(() => {
        discovered = null;
      });
    }
    return discovered;
  }

  return {
    async authorizationUrl(request: SignInRequest): Promise<string> {
      const { endpoints } = await provider();
      const url = new URL(endpoints.authorizationEndpoint);
      url.search = new URLSearchParams({
        client_id: settings.clientId,
        redirect_uri: settings.redirectUri,
        response_type: "code",
        scope: settings.scopes,
        state: request.state,
        nonce: request.nonce,
        code_challenge: createHash("sha256").update(request.codeVerifier).digest("base64url"),
        code_challenge_method: "S256",
        ...settings.authorizationParams,
      }).toString();
      return url.toString();
    },

    /**
     * Exchanges the code and verifies the ID token: issuer, audience, expiry, nonce. The
     * address and name come from the ID token, or from the userinfo endpoint when the ID
     * token has no address; an address that must be verified must say so where it came from.
     */
    async identify(code: string, request: SignInRequest, now: Date): Promise<Identity> {
      const { endpoints, keys } = await provider();
      const tokens = await getJson(
        endpoints.tokenEndpoint,
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            redirect_uri: settings.redirectUri,
            client_id: settings.clientId,
            client_secret: settings.clientSecret,
            code_verifier: request.codeVerifier,
          }),
        },
        "token_exchange_failed",
        "token endpoint",
      );
      if (typeof tokens.id_token !== "string")
        throw new SignInError("token_exchange_failed", "The token endpoint sent no ID token");

      let payload: Record<string, unknown>;
      try {
        ({ payload } = await jwtVerify(tokens.id_token, keys, {
          issuer: [...endpoints.issuers],
          audience: settings.clientId,
          algorithms: ["RS256"],
          currentDate: now,
          clockTolerance: CLOCK_TOLERANCE_S,
          requiredClaims: ["sub", "exp", "iat"],
        }));
      } catch (error) {
        throw new SignInError("invalid_id_token", `The ID token is invalid: ${error}`);
      }
      if (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== settings.clientId)
        throw new SignInError("invalid_id_token", "The ID token was issued to another client");
      if (payload.nonce !== request.nonce)
        throw new SignInError("nonce_mismatch", "The ID token's nonce does not match");
      const sub = optionalString(payload.sub);
      if (!sub) throw new SignInError("invalid_id_token", "The ID token lacks sub");

      let claims = payload;
      if (!optionalString(payload.email)) {
        if (!endpoints.userinfoEndpoint || typeof tokens.access_token !== "string")
          throw new SignInError("email_missing", "The ID token has no address and no userinfo");
        const userinfo = await getJson(
          endpoints.userinfoEndpoint,
          { headers: { authorization: `Bearer ${tokens.access_token}` } },
          "token_exchange_failed",
          "userinfo endpoint",
        );
        if (userinfo.sub !== sub)
          throw new SignInError("invalid_id_token", "The userinfo is of another subject");
        claims = userinfo;
      }
      const email = optionalString(claims.email);
      if (!email) throw new SignInError("email_missing", "The provider names no address");
      if (
        settings.requireVerifiedEmail &&
        claims.email_verified !== true &&
        claims.email_verified !== "true"
      )
        throw new SignInError("email_not_verified", "The address is not verified");
      return {
        sub,
        email: email.toLowerCase(),
        name: optionalString(claims.name) ?? optionalString(payload.name),
        picture: pictureUrl(claims.picture) ?? pictureUrl(payload.picture),
      };
    },
  };
}

export type OidcClient = ReturnType<typeof oidcClient>;
