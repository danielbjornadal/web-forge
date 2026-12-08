import { Readable } from "node:stream";
import { Hono } from "hono";
import type { AppEnv } from "../../env";
import { AppError } from "../../errors";
import type { ServiceDeps } from "../../services/deps";
import { readScreenshotLink } from "../../services/screenshot-links";

/**
 * A screenshot shared by `forge_screenshot_page` with `link`, for tools that fetch a file by
 * address. It takes no key: the id in the path is the capability, and it expires. The file
 * name segment is not checked. `no-store` keeps proxies such as Cloudflare, which cache image
 * paths by default, from serving it past its expiry.
 */
export function screenshotRoutes(deps: ServiceDeps) {
  return new Hono<AppEnv>().get("/screenshots/:id/:file", async (c) => {
    const shot = await readScreenshotLink(deps, c.req.param("id"));
    if (!shot) throw new AppError("not_found", "The screenshot does not exist or has expired");
    const headers: Record<string, string> = {
      "content-type": shot.contentType,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex, nofollow",
    };
    if (shot.contentLength !== undefined) headers["content-length"] = String(shot.contentLength);
    return new Response(Readable.toWeb(shot.body) as ReadableStream, { status: 200, headers });
  });
}
