import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError } from "zod";
import type { AppEnv } from "./env";

/** Stable error codes. Clients branch on `code`; `message` is for people and may change. */
export const errorStatus = {
  validation_failed: 400,
  url_not_allowed: 400,
  /** The client closed the connection before the image was ready; nobody reads this answer. */
  cancelled: 400,
  unauthorized: 401,
  not_found: 404,
  /** The page has no element with the requested `elementId`, or it is not shown. */
  element_not_found: 404,
  payload_too_large: 413,
  image_too_large: 422,
  internal_error: 500,
  navigation_failed: 502,
  busy: 503,
  timeout: 504,
} as const satisfies Record<string, ContentfulStatusCode>;

export type ErrorCode = keyof typeof errorStatus;

export type ErrorBody = { error: { code: ErrorCode; message: string; details?: unknown } };

/** Throw from a route or service to answer with `{ error: { code, message, details } }`. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = "AppError";
  }

  get status(): ContentfulStatusCode {
    return errorStatus[this.code];
  }
}

const codeByStatus = new Map<number, ErrorCode>(
  Object.entries(errorStatus).map(([code, status]) => [status, code as ErrorCode]),
);
codeByStatus.set(400, "validation_failed");
codeByStatus.set(404, "not_found");

function body(code: ErrorCode, message: string, details?: unknown): ErrorBody {
  return { error: details === undefined ? { code, message } : { code, message, details } };
}

export function onError(error: Error, c: Context<AppEnv>) {
  if (error instanceof AppError)
    return c.json(body(error.code, error.message, error.details), error.status, error.headers);
  if (error instanceof ZodError) {
    const details = error.issues.map((issue) => ({
      path: issue.path.map(String),
      message: issue.message,
    }));
    return c.json(body("validation_failed", "The request is invalid", details), 400);
  }
  if (error instanceof HTTPException && error.status < 500) {
    const code = codeByStatus.get(error.status) ?? "validation_failed";
    return c.json(body(code, error.message || code), error.status as ContentfulStatusCode);
  }
  c.get("logger").error({ err: error }, "Unhandled error");
  return c.json(body("internal_error", "Something went wrong"), 500);
}

export function onNotFound(c: Context<AppEnv>) {
  return c.json(body("not_found", `No route for ${c.req.method} ${c.req.path}`), 404);
}
