import type { Logger } from "../../logger";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 5_000;

/** The visitor who solved a captcha: their address, and the hostname their post was sent to. */
export type CaptchaVisitor = { ip: string | undefined; hostname: string | undefined };

/** Checks the answer of a captcha a visitor solved. */
export interface CaptchaVerifier {
  verify(token: string, visitor: CaptchaVisitor): Promise<boolean>;
}

/**
 * Cloudflare Turnstile's Siteverify with the secret key. A token works once, and only on the
 * hostname it was solved on: one widget covers every site, so a token solved on one site
 * would otherwise pass on any other. A failing Siteverify refuses the submission.
 */
export function turnstileVerifier(options: {
  secretKey: string;
  logger: Logger;
  fetch?: typeof fetch;
}): CaptchaVerifier {
  const doFetch = options.fetch ?? fetch;
  return {
    async verify(token, visitor) {
      if (!visitor.hostname) return false;
      const body = new URLSearchParams({ secret: options.secretKey, response: token });
      if (visitor.ip) body.set("remoteip", visitor.ip);
      try {
        const response = await doFetch(SITEVERIFY_URL, {
          method: "POST",
          body,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const result = (await response.json()) as {
          success?: unknown;
          hostname?: unknown;
          "error-codes"?: unknown;
        };
        if (result.success !== true) {
          options.logger.info({ errorCodes: result["error-codes"] }, "Turnstile refused a token");
          return false;
        }
        if (result.hostname !== visitor.hostname) {
          options.logger.info("Turnstile token solved on another hostname");
          return false;
        }
        return true;
      } catch (error) {
        options.logger.warn({ err: error }, "Turnstile Siteverify failed");
        return false;
      }
    },
  };
}
