import { Readable } from "node:stream";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../../env";
import type { ServiceDeps } from "../../services/deps";
import { getDraft } from "../../services/draft";
import { createPreviewLink } from "../../services/preview";
import { getSnapshot, listSnapshots, publishSite, rollbackSite } from "../../services/publish";
import {
  archiveSite,
  type CreateSiteInput,
  createSite,
  deleteSite,
  getSite,
  listSites,
  restoreSite,
  setSiteLive,
  type UpdateSettingsInput,
  updateSiteSettings,
} from "../../services/sites";
import { openSiteThumbnail } from "../../services/thumbnails";
import { readJson } from "./http";

const rollbackSchema = z.strictObject({ snapshotId: z.string() });

export function siteRoutes(deps: ServiceDeps) {
  return new Hono<AppEnv>()
    .get("/sites", async (c) => c.json({ sites: await listSites(deps, c.get("principal")) }))
    .post("/sites", async (c) => {
      const site = await createSite(
        deps,
        c.get("principal"),
        (await readJson(c)) as CreateSiteInput,
      );
      return c.json({ site }, 201);
    })
    .get("/sites/:siteId", async (c) =>
      c.json({ site: await getSite(deps, c.get("principal"), c.req.param("siteId")) }),
    )
    .patch("/sites/:siteId/settings", async (c) => {
      const site = await updateSiteSettings(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        (await readJson(c)) as UpdateSettingsInput,
      );
      return c.json({ site });
    })
    .delete("/sites/:siteId", async (c) => {
      await deleteSite(deps, c.get("principal"), c.req.param("siteId"));
      return c.body(null, 204);
    })
    .post("/sites/:siteId/archive", async (c) =>
      c.json({ site: await archiveSite(deps, c.get("principal"), c.req.param("siteId")) }),
    )
    .post("/sites/:siteId/restore", async (c) =>
      c.json({ site: await restoreSite(deps, c.get("principal"), c.req.param("siteId")) }),
    )
    .post("/sites/:siteId/live", async (c) =>
      c.json({ site: await setSiteLive(deps, c.get("principal"), c.req.param("siteId"), true) }),
    )
    .delete("/sites/:siteId/live", async (c) =>
      c.json({ site: await setSiteLive(deps, c.get("principal"), c.req.param("siteId"), false) }),
    )
    .get("/sites/:siteId/thumbnail", async (c) => {
      const image = await openSiteThumbnail(deps, c.get("principal"), c.req.param("siteId"));
      const headers: Record<string, string> = {
        "content-type": "image/webp",
        "x-content-type-options": "nosniff",
        "cache-control": "private, max-age=31536000, immutable",
      };
      if (image.contentLength !== undefined)
        headers["content-length"] = String(image.contentLength);
      return new Response(Readable.toWeb(image.body) as ReadableStream, { status: 200, headers });
    })
    .get("/sites/:siteId/draft", async (c) =>
      c.json(await getDraft(deps, c.get("principal"), c.req.param("siteId"))),
    )
    .post("/sites/:siteId/publish", async (c) => {
      const snapshot = await publishSite(deps, c.get("principal"), c.req.param("siteId"));
      return c.json({ snapshot }, 201);
    })
    .get("/sites/:siteId/snapshots", async (c) =>
      c.json({ snapshots: await listSnapshots(deps, c.get("principal"), c.req.param("siteId")) }),
    )
    .get("/sites/:siteId/snapshots/:snapshotId", async (c) =>
      c.json(
        await getSnapshot(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.param("snapshotId"),
        ),
      ),
    )
    .post("/sites/:siteId/rollback", async (c) => {
      const { snapshotId } = rollbackSchema.parse(await readJson(c));
      const snapshot = await rollbackSite(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        snapshotId,
      );
      return c.json({ snapshot });
    })
    .post("/sites/:siteId/preview-links", async (c) => {
      const link = await createPreviewLink(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        (await readJson(c)) as Parameters<typeof createPreviewLink>[3],
      );
      return c.json(link, 201);
    });
}
