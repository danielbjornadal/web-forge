import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../env";
import type { Logger } from "../logger";

/**
 * Claim and invite tokens and the ids of shared screenshots open what they name, so logs
 * carry them redacted wherever a client puts one in an address.
 */
export const loggedPath = (path: string) =>
  path
    .replace(/^\/(claim|invite)\/[^/]+/, "/$1/<token>")
    .replace(/^\/v1\/(claims|invites)\/(?!(?:lookup|redeem|accept)$)[^/]+/, "/v1/$1/<token>")
    .replace(/^\/v1\/screenshots\/[^/]+/, "/v1/screenshots/<id>");

/**
 * Gives each request a child logger with its request id (set by hono's
 * `requestId()` before this) and logs one line when the response is sent.
 */
export function requestContext(logger: Logger) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const log = logger.child({ requestId: c.get("requestId") });
    c.set("logger", log);
    const started = performance.now();
    await next();
    const status = c.res.status;
    log[status >= 500 ? "error" : "info"](
      {
        method: c.req.method,
        path: loggedPath(c.req.path),
        status,
        durationMs: Math.round(performance.now() - started),
      },
      "request",
    );
  });
}
