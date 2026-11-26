import { Hono, type MiddlewareHandler } from "hono";
import { bearerAuth } from "../../auth/middleware";
import type { AppEnv } from "../../env";
import type { ServiceDeps } from "../../services/deps";
import { collectionRoutes } from "./collections";
import { contentRoutes } from "./content";
import { requestBodyLimit } from "./http";
import { mediaRoutes } from "./media";
import { pageRoutes } from "./pages";
import { previewRoutes } from "./preview";
import { siteRoutes } from "./sites";

export type V1Options = {
  /** Runs before every `/v1` route, ahead of authentication: the place for rate limiting. */
  limiter?: MiddlewareHandler<AppEnv>;
};

/** The `/v1` API. Every route needs an API key, except the preview document, which takes a preview token. */
export function v1Routes(deps: ServiceDeps, options: V1Options = {}) {
  const app = new Hono<AppEnv>();
  if (options.limiter) app.use("*", options.limiter);
  app.use("*", requestBodyLimit);
  app.route("/", previewRoutes(deps));

  const auth = bearerAuth(deps.db, deps.clock);
  app.use("/sites", auth);
  app.use("/sites/*", auth);
  app.use("/content/*", auth);
  app.route("/", siteRoutes(deps));
  app.route("/", pageRoutes(deps));
  app.route("/", collectionRoutes(deps));
  app.route("/", mediaRoutes(deps));
  app.route("/", contentRoutes(deps));
  return app;
}
