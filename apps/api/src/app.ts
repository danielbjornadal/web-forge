import { Hono, type MiddlewareHandler } from "hono";
import { requestId } from "hono/request-id";
import type { AuthSettings } from "./auth/settings";
import type { AppEnv } from "./env";
import { onError, onNotFound } from "./errors";
import type { Logger } from "./logger";
import { mcpRoutes } from "./mcp/http";
import type { McpOptions } from "./mcp/tool";
import { requestContext } from "./middleware/request-context";
import { authRoutes } from "./routes/auth";
import { healthRoutes } from "./routes/health";
import { type InternalOptions, internalRoutes } from "./routes/internal";
import { studioRoutes } from "./routes/studio";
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
  /** Sign-in at `/auth` and the sessions `/v1` accepts besides API keys. */
  auth: AuthSettings;
  /** Runs before every `/v1` and `/auth` route and `/mcp`, ahead of authentication: the place for rate limiting. */
  limiter?: MiddlewareHandler<AppEnv>;
  /** The MCP endpoint at `/mcp`; absent, there is none. */
  mcp?: McpOptions;
  /** The built Studio, served for every other GET; absent, the API serves no Studio. */
  studioDistDir?: string;
  /** `/internal`, the routes for the other services: contact form submissions and live content for the renderer. */
  internal?: InternalOptions;
};

export function createApp(deps: AppDeps) {
  const app = new Hono<AppEnv>();
  app.use(requestId({ limitLength: 128 }));
  app.use(requestContext(deps.logger));
  app.onError(onError);
  app.notFound(onNotFound);

  app.route("/", healthRoutes(deps.readiness));
  if (deps.limiter) app.use("/auth/*", deps.limiter);
  app.route("/auth", authRoutes(deps.services, deps.auth));
  app.route(
    "/v1",
    v1Routes(deps.services, deps.auth, deps.limiter ? { limiter: deps.limiter } : {}),
  );
  if (deps.mcp) app.route("/mcp", mcpRoutes(deps.services, deps.mcp, deps.limiter));
  if (deps.internal) app.route("/internal", internalRoutes(deps.internal));
  if (deps.studioDistDir)
    app.route("/", studioRoutes(deps.studioDistDir, deps.services.preview.baseUrl));

  return app;
}

export type App = ReturnType<typeof createApp>;
