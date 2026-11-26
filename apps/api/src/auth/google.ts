import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { GoogleSettings } from "./settings";

/** Google's OpenID provider. */
export const googleEndpoints = {
  authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenEndpoint: "https://oauth2.googleapis.com/token",
  jwksUri: "https://www.googleapis.com/oauth2/v3/certs",
};

const issuers = ["https://accounts.google.com", "accounts.google.com"];
const TOKEN_TIMEOUT_MS = 10_000;
/** Allowed difference between our clock and Google's when checking `exp` and `iat`. */
const CLOCK_TOLERANCE_S = 60;

/** What one sign-in attempt carries from the start to the callback. */
export type SignInRequest = { state: string; nonce: string; codeVerifier: string };

export type GoogleIdentity = {
  sub: string;
  /** Lowercase. */
  email: string;
  name: string | null;
  picture: string | null;
};

export type SignInFailure =
  | "token_exchange_failed"
  | "invalid_id_token"
  | "nonce_mismatch"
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

/**
 * The OpenID Connect authorization code flow with PKCE against Google: the URL that
 * starts it, and the identity behind the code the callback receives.
 */
export function googleClient(settings: GoogleSettings) {
  const keys = settings.keys ?? createRemoteJWKSet(new URL(settings.jwksUri));
  const fetchFn = settings.fetch ?? fetch;

  async function exchange(code: string, request: SignInRequest): Promise<string> {
    let response: Response;
    try {
      response = await fetchFn(settings.tokenEndpoint, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: settings.redirectUri,
          client_id: settings.clientId,
          client_secret: settings.clientSecret,
          code_verifier: request.codeVerifier,
        }),
        signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
      });
    } catch (error) {
      throw new SignInError("token_exchange_failed", `The token endpoint failed: ${error}`);
    }
    if (!response.ok)
      throw new SignInError(
        "token_exchange_failed",
        `The token endpoint answered ${response.status}`,
      );
    const body = (await response.json().catch(() => null)) as { id_token?: unknown } | null;
    if (typeof body?.id_token !== "string")
      throw new SignInError("token_exchange_failed", "The token endpoint sent no ID token");
    return body.id_token;
  }

  return {
    authorizationUrl(request: SignInRequest): string {
      const url = new URL(settings.authorizationEndpoint);
      url.search = new URLSearchParams({
        client_id: settings.clientId,
        redirect_uri: settings.redirectUri,
        response_type: "code",
        scope: "openid email profile",
        state: request.state,
        nonce: request.nonce,
        code_challenge: createHash("sha256").update(request.codeVerifier).digest("base64url"),
        code_challenge_method: "S256",
        prompt: "select_account",
      }).toString();
      return url.toString();
    },

    /** Exchanges the code and verifies the ID token: issuer, audience, expiry, nonce, verified address. */
    async identify(code: string, request: SignInRequest, now: Date): Promise<GoogleIdentity> {
      const idToken = await exchange(code, request);
      let payload: Record<string, unknown>;
      try {
        ({ payload } = await jwtVerify(idToken, keys, {
          issuer: issuers,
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
      if (payload.email_verified !== true && payload.email_verified !== "true")
        throw new SignInError("email_not_verified", "The Google account's address is not verified");
      const sub = optionalString(payload.sub);
      const email = optionalString(payload.email);
      if (!sub || !email)
        throw new SignInError("invalid_id_token", "The ID token lacks sub or email");
      return {
        sub,
        email: email.toLowerCase(),
        name: optionalString(payload.name),
        picture: optionalString(payload.picture),
      };
    },
  };
}

export type GoogleClient = ReturnType<typeof googleClient>;
