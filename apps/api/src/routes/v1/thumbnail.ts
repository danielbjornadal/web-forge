import { Readable } from "node:stream";
import { Hono } from "hono";
import type { AppEnv } from "../../env";
import type { ServiceDeps } from "../../services/deps";
import { openSiteThumbnail } from "../../services/thumbnails";

/** The screenshot of a site's home page, for the Studio's list of sites. */
export function thumbnailRoutes(deps: ServiceDeps) {
  return new Hono<AppEnv>().get("/sites/:siteId/thumbnail", async (c) => {
    const image = await openSiteThumbnail(deps, c.get("principal"), c.req.param("siteId"));
    const headers: Record<string, string> = {
      "content-type": "image/webp",
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=31536000, immutable",
    };
    if (image.contentLength !== undefined) headers["content-length"] = String(image.contentLength);
    return new Response(Readable.toWeb(image.body) as ReadableStream, { status: 200, headers });
  });
}
