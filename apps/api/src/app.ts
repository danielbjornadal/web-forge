import { Hono, type MiddlewareHandler } from "hono";
import { requestId } from "hono/request-id";
import type { AppEnv } from "./env";
import { onError, onNotFound } from "./errors";
import type { Logger } from "./logger";
import { mcpRoutes } from "./mcp/http";
import type { McpOptions } from "./mcp/tool";
import { requestContext } from "./middleware/request-context";
import { healthRoutes } from "./routes/health";
import { v1Routes } from "./routes/v1";
import type { ServiceDeps } from "./services/deps";
import type { ReadinessCheck } from "./services/readiness";

/**
 * What the app needs from outside. `main.ts` builds the real ones; tests pass
 * their own. Route modules under `routes/` take what they use from here.
 */
export type AppDeps = {
  logger: Logger;
  /** Dependency checks behind `/readyz`, by name. */
  readiness: Record<string, ReadinessCheck>;
  /** Database, storage, clock and settings of the services behind `/v1`. */
  services: ServiceDeps;
  /** Runs before every `/v1` route and `/mcp`, ahead of authentication: the place for rate limiting. */
  limiter?: MiddlewareHandler<AppEnv>;
  /** The MCP endpoint at `/mcp`; absent, there is none. */
  mcp?: McpOptions;
};

export function createApp(deps: AppDeps) {
  const app = new Hono<AppEnv>();
  app.use(requestId({ limitLength: 128 }));
  app.use(requestContext(deps.logger));
  app.onError(onError);
  app.notFound(onNotFound);

  app.route("/", healthRoutes(deps.readiness));
  app.route("/v1", v1Routes(deps.services, deps.limiter ? { limiter: deps.limiter } : {}));
  if (deps.mcp) app.route("/mcp", mcpRoutes(deps.services, deps.mcp, deps.limiter));

  return app;
}

export type App = ReturnType<typeof createApp>;
