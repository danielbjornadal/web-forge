import { Hono } from "hono";
import { requestId } from "hono/request-id";
import type { AppEnv } from "./env";
import { onError, onNotFound } from "./errors";
import type { Logger } from "./logger";
import { requestContext } from "./middleware/request-context";
import { healthRoutes } from "./routes/health";
import type { ReadinessCheck } from "./services/readiness";

/**
 * What the app needs from outside. `main.ts` builds the real ones; tests pass
 * their own. Route modules under `routes/` take what they use from here.
 */
export type AppDeps = {
  logger: Logger;
  /** Dependency checks behind `/readyz`, by name. */
  readiness: Record<string, ReadinessCheck>;
};

export function createApp(deps: AppDeps) {
  const app = new Hono<AppEnv>();
  app.use(requestId({ limitLength: 128 }));
  app.use(requestContext(deps.logger));
  app.onError(onError);
  app.notFound(onNotFound);

  app.route("/", healthRoutes(deps.readiness));

  return app;
}

export type App = ReturnType<typeof createApp>;
