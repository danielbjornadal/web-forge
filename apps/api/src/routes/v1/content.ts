import { type Context, Hono } from "hono";
import type { AppEnv } from "../../env";
import { getPublishedCollection, getPublishedDocument } from "../../services/content";
import type { ServiceDeps } from "../../services/deps";

function cacheHeaders(c: Context<AppEnv>, etag: string) {
  c.header("etag", etag);
  c.header("cache-control", "private, no-cache");
}

const options = (c: Context<AppEnv>) => ({
  ifNoneMatch: c.req.header("if-none-match"),
  locale: c.req.query("locale"),
});

/** The read API: published content for bespoke frontends, with the snapshot id as ETag. */
export function contentRoutes(deps: ServiceDeps) {
  return new Hono<AppEnv>()
    .get("/content/sites/:siteId", async (c) => {
      const published = await getPublishedDocument(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        options(c),
      );
      cacheHeaders(c, published.etag);
      if (published.notModified) return c.body(null, 304);
      return c.json(published.document);
    })
    .get("/content/sites/:siteId/collections/:slug", async (c) => {
      const { siteId, slug } = c.req.param();
      const published = await getPublishedCollection(
        deps,
        c.get("principal"),
        siteId,
        slug,
        options(c),
      );
      cacheHeaders(c, published.etag);
      if (published.notModified) return c.body(null, 304);
      return c.json({ collection: published.collection, items: published.items });
    });
}
