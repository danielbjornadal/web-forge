import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../env";
import type { Logger } from "../logger";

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
        path: c.req.path,
        status,
        durationMs: Math.round(performance.now() - started),
      },
      "request",
    );
  });
}
