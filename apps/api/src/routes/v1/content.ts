import { type Context, Hono } from "hono";
import type { AppEnv } from "../../env";
import { getPublishedCollection, getPublishedDocument, snapshotEtag } from "../../services/content";
import type { ServiceDeps } from "../../services/deps";

function cacheHeaders(c: Context<AppEnv>, snapshotId: string) {
  c.header("etag", snapshotEtag(snapshotId));
  c.header("cache-control", "private, no-cache");
}

/** The read API: published content for bespoke frontends, with the snapshot id as ETag. */
export function contentRoutes(deps: ServiceDeps) {
  return new Hono<AppEnv>()
    .get("/content/sites/:siteId", async (c) => {
      const published = await getPublishedDocument(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        {
          ifNoneMatch: c.req.header("if-none-match"),
        },
      );
      cacheHeaders(c, published.snapshotId);
      if (published.notModified) return c.body(null, 304);
      return c.json(published.document);
    })
    .get("/content/sites/:siteId/collections/:slug", async (c) => {
      const { siteId, slug } = c.req.param();
      const published = await getPublishedCollection(deps, c.get("principal"), siteId, slug, {
        ifNoneMatch: c.req.header("if-none-match"),
      });
      cacheHeaders(c, published.snapshotId);
      if (published.notModified) return c.body(null, 304);
      return c.json({ collection: published.collection, items: published.items });
    });
}
