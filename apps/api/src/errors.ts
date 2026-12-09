import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError } from "zod";
import type { AppEnv } from "./env";

/** Stable error codes. Clients branch on `code`; `message` is for people and may change. */
export const errorStatus = {
  bad_request: 400,
  validation_failed: 400,
  captcha_failed: 400,
  unauthorized: 401,
  invalid_preview_token: 401,
  forbidden: 403,
  csrf_refused: 403,
  claim_email_mismatch: 403,
  invite_email_mismatch: 403,
  not_found: 404,
  form_not_found: 404,
  booking_not_found: 404,
  method_not_allowed: 405,
  conflict: 409,
  revision_conflict: 409,
  draft_changed: 409,
  media_in_use: 409,
  custom_section_in_use: 409,
  last_owner: 409,
  slot_taken: 409,
  claim_expired: 410,
  claim_used: 410,
  invite_expired: 410,
  invite_used: 410,
  payload_too_large: 413,
  unsupported_media_type: 415,
  invalid_props: 422,
  invalid_document: 422,
  url_not_allowed: 422,
  invalid_custom_section: 422,
  invalid_submission: 422,
  invalid_hostname: 422,
  rate_limited: 429,
  internal_error: 500,
  fetch_failed: 502,
  cloudflare_failed: 502,
  auth_not_configured: 503,
  sandbox_not_configured: 503,
  sandbox_busy: 503,
  sandbox_unavailable: 503,
  domains_not_configured: 503,
} as const satisfies Record<string, ContentfulStatusCode>;

export type ErrorCode = keyof typeof errorStatus;

export type ErrorBody = { error: { code: ErrorCode; message: string; details?: unknown } };

/** Throw from a route or service to answer with `{ error: { code, message, details } }`. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }

  get status(): ContentfulStatusCode {
    return errorStatus[this.code];
  }
}

const codeByStatus = new Map<number, ErrorCode>([
  [400, "bad_request"],
  [401, "unauthorized"],
  [403, "forbidden"],
  [404, "not_found"],
  [405, "method_not_allowed"],
  [409, "conflict"],
  [413, "payload_too_large"],
  [415, "unsupported_media_type"],
  [429, "rate_limited"],
]);

function body(code: ErrorCode, message: string, details?: unknown): ErrorBody {
  return { error: details === undefined ? { code, message } : { code, message, details } };
}

export function onError(error: Error, c: Context<AppEnv>) {
  if (error instanceof AppError) {
    const retryAfter = (error.details as { retryAfterSeconds?: unknown } | undefined)
      ?.retryAfterSeconds;
    if (error.code === "rate_limited" && typeof retryAfter === "number")
      c.header("Retry-After", String(retryAfter));
    return c.json(body(error.code, error.message, error.details), error.status);
  }
  if (error instanceof ZodError) {
    const details = error.issues.map((issue) => ({
      path: issue.path.map(String),
      message: issue.message,
    }));
    return c.json(body("validation_failed", "The request is invalid", details), 400);
  }
  if (error instanceof HTTPException && error.status < 500) {
    const code = codeByStatus.get(error.status) ?? "bad_request";
    return c.json(body(code, error.message || code), error.status as ContentfulStatusCode);
  }
  c.get("logger").error({ err: error }, "Unhandled error");
  return c.json(body("internal_error", "Something went wrong"), 500);
}

export function onNotFound(c: Context<AppEnv>) {
  return c.json(body("not_found", `No route for ${c.req.method} ${c.req.path}`), 404);
}
