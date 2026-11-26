import { Hono } from "hono";
import { requestId } from "hono/request-id";
import type { ScreenshotConfig } from "./config";
import type { AppEnv } from "./env";
import { onError, onNotFound } from "./errors";
import type { Logger } from "./logger";
import { requestContext } from "./middleware/request-context";
import { healthRoutes } from "./routes/health";
import { screenshotRoutes } from "./routes/screenshots";
import type { Shooter } from "./shooter";

/** What the app needs from outside. `main.ts` builds the real ones; tests pass their own. */
export type AppDeps = {
  config: Pick<
    ScreenshotConfig,
    "token" | "allowedPrefixes" | "sharedPaths" | "concurrency" | "queueSize" | "timeoutMs"
  >;
  shooter: Shooter;
  logger: Logger;
};

export function createApp({ config, shooter, logger }: AppDeps) {
  const app = new Hono<AppEnv>();
  app.use(requestId({ limitLength: 128 }));
  app.use(requestContext(logger));
  app.onError(onError);
  app.notFound(onNotFound);

  app.route("/", healthRoutes(shooter));
  app.route(
    "/",
    screenshotRoutes(shooter, {
      token: config.token,
      allowedPrefixes: config.allowedPrefixes,
      sharedPaths: config.sharedPaths,
      concurrency: config.concurrency,
      queueSize: config.queueSize,
      retryAfterSeconds: Math.ceil(config.timeoutMs / 1000),
    }),
  );

  return app;
}

export type App = ReturnType<typeof createApp>;
