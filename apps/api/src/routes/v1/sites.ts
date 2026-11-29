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
  getSite,
  listSites,
  type UpdateSettingsInput,
  updateSiteSettings,
} from "../../services/sites";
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
    .post("/sites/:siteId/archive", async (c) =>
      c.json({ site: await archiveSite(deps, c.get("principal"), c.req.param("siteId")) }),
    )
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
