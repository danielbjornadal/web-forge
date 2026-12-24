import { Hono, type MiddlewareHandler } from "hono";
import { authenticate } from "../../auth/middleware";
import type { AuthSettings } from "../../auth/settings";
import type { AppEnv } from "../../env";
import type { ServiceDeps } from "../../services/deps";
import { accountRoutes } from "./account";
import { contentRoutes } from "./content";
import { customerExportRoutes } from "./customer-export";
import { requestBodyLimit } from "./http";
import { mediaRoutes } from "./media";
import { operationRoutes } from "./operations";
import { previewRoutes } from "./preview";
import { screenshotRoutes } from "./screenshots";
import { statusRoutes } from "./status";
import { thumbnailRoutes } from "./thumbnail";

export type V1Options = {
  /** Runs before every `/v1` route, ahead of authentication: the place for rate limiting. */
  limiter?: MiddlewareHandler<AppEnv>;
};

/**
 * The `/v1` API. Every route needs an API key or a Studio session, except the preview
 * document, which takes a preview token, shared screenshots, whose address is the key, and the
 * status for uptime monitors.
 */
export function v1Routes(deps: ServiceDeps, auth: AuthSettings, options: V1Options = {}) {
  const app = new Hono<AppEnv>();
  if (options.limiter) app.use("*", options.limiter);
  app.use("*", requestBodyLimit);
  app.route("/", previewRoutes(deps));
  app.route("/", screenshotRoutes(deps));
  app.route("/", statusRoutes(deps));

  const authenticated = authenticate(deps.db, deps.clock, auth);
  for (const path of [
    "/me",
    "/attention",
    "/sites",
    "/sites/*",
    "/content/*",
    "/claims/*",
    "/invites/*",
  ])
    app.use(path, authenticated);
  app.route("/", accountRoutes(deps));
  app.route("/", thumbnailRoutes(deps));
  app.route("/", mediaRoutes(deps));
  app.route("/", contentRoutes(deps));
  // Before the definitions, among which getCustomer matches the address of the export.
  app.route("/", customerExportRoutes(deps));
  app.route("/", operationRoutes(deps));
  return app;
}
