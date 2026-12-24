import { Hono, type MiddlewareHandler } from "hono";
import { authenticate } from "../../auth/middleware";
import type { AuthSettings } from "../../auth/settings";
import type { AppEnv } from "../../env";
import type { ServiceDeps } from "../../services/deps";
import { attentionRoutes, statusRoutes } from "./attention";
import { bookingRoutes } from "./bookings";
import { collectionRoutes } from "./collections";
import { contentRoutes } from "./content";
import { customSectionRoutes } from "./custom-sections";
import { dataSourceRoutes } from "./data-sources";
import { domainRoutes } from "./domains";
import { requestBodyLimit } from "./http";
import { mediaRoutes } from "./media";
import { memberRoutes } from "./members";
import { operationRoutes } from "./operations";
import { pageRoutes } from "./pages";
import { previewRoutes } from "./preview";
import { screenshotRoutes } from "./screenshots";
import { siteRoutes } from "./sites";
import { translationRoutes } from "./translations";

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
  app.route("/", attentionRoutes(deps));
  app.route("/", memberRoutes(deps));
  app.route("/", siteRoutes(deps));
  app.route("/", pageRoutes(deps));
  app.route("/", collectionRoutes(deps));
  app.route("/", customSectionRoutes(deps));
  app.route("/", dataSourceRoutes(deps));
  app.route("/", translationRoutes(deps));
  app.route("/", mediaRoutes(deps));
  app.route("/", domainRoutes(deps));
  app.route("/", contentRoutes(deps));
  // Before the definitions, among which getCustomer matches the address of the export.
  app.route("/", bookingRoutes(deps));
  app.route("/", operationRoutes(deps));
  return app;
}
