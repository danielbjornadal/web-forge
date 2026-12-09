import type { SiteLocale } from "@forge/schema";
import type { Logger } from "../logger";

/** Longer than the API takes at most to store a submission and hand the e-mail to SMTP. */
const TIMEOUT_MS = 30_000;

/** What the renderer forwards of a contact form post. */
export type FormSubmission = {
  siteId: string;
  snapshotId: string;
  sectionId: string;
  pagePath: string;
  /** The posted values by input name, without the honeypot, `_ts` and the Turnstile token. */
  fields: Record<string, string>;
  ip?: string;
  /** The hostname the visitor posted to. */
  hostname: string;
  userAgent?: string;
  turnstileToken?: string;
  /** The further language the form was shown in; `pagePath` then has its prefix. */
  locale?: SiteLocale;
};

export type FormSubmitResult =
  | { ok: true }
  | { ok: false; reason: "invalid" | "captcha_failed" | "rate_limited" | "unavailable" };

export interface FormsApi {
  submit(submission: FormSubmission): Promise<FormSubmitResult>;
}

/**
 * Contact form posts to the content API: `POST <apiUrl>/internal/forms/submissions`
 * with `Authorization: Bearer <FORMS_INTERNAL_TOKEN>`.
 */
export function createFormsApi(options: {
  apiUrl: string;
  token: string;
  logger: Logger;
  fetch?: typeof fetch;
}): FormsApi {
  const doFetch = options.fetch ?? fetch;
  return {
    async submit(submission) {
      let response: Response;
      try {
        response = await doFetch(`${options.apiUrl}/internal/forms/submissions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${options.token}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(submission),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (error) {
        options.logger.warn({ err: error }, "Form submission request failed");
        return { ok: false, reason: "unavailable" };
      }
      if (response.ok) {
        await response.body?.cancel();
        return { ok: true };
      }
      const body = (await response.json().catch(() => null)) as {
        error?: { code?: unknown };
      } | null;
      const code = body?.error?.code;
      if (response.status === 429) return { ok: false, reason: "rate_limited" };
      if (code === "captcha_failed") return { ok: false, reason: "captcha_failed" };
      if (code === "form_not_found") return { ok: false, reason: "invalid" };
      if (response.status === 400 || response.status === 422)
        return { ok: false, reason: "invalid" };
      options.logger.warn({ status: response.status, code }, "Form submission refused");
      return { ok: false, reason: "unavailable" };
    },
  };
}
