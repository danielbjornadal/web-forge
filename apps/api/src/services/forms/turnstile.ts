import type { Logger } from "../../logger";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 5_000;

/** Checks the answer of a captcha a visitor solved. */
export interface CaptchaVerifier {
  verify(token: string, ip: string | undefined): Promise<boolean>;
}

/**
 * Cloudflare Turnstile's Siteverify with the secret key. A token works once; a failing
 * Siteverify refuses the submission.
 */
export function turnstileVerifier(options: {
  secretKey: string;
  logger: Logger;
  fetch?: typeof fetch;
}): CaptchaVerifier {
  const doFetch = options.fetch ?? fetch;
  return {
    async verify(token, ip) {
      const body = new URLSearchParams({ secret: options.secretKey, response: token });
      if (ip) body.set("remoteip", ip);
      try {
        const response = await doFetch(SITEVERIFY_URL, {
          method: "POST",
          body,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const result = (await response.json()) as { success?: unknown; "error-codes"?: unknown };
        if (result.success === true) return true;
        options.logger.info({ errorCodes: result["error-codes"] }, "Turnstile refused a token");
        return false;
      } catch (error) {
        options.logger.warn({ err: error }, "Turnstile Siteverify failed");
        return false;
      }
    },
  };
}
