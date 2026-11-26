import { Hono } from "hono";
import type { AppEnv } from "../../env";
import {
  deleteCustomSection,
  getCustomSection,
  listCustomSections,
  saveCustomSection,
} from "../../services/custom-sections";
import type { ServiceDeps } from "../../services/deps";
import { readJson } from "./http";

export function customSectionRoutes(deps: ServiceDeps) {
  const base = "/sites/:siteId/custom-sections";
  return new Hono<AppEnv>()
    .get(base, async (c) =>
      c.json({
        customSections: await listCustomSections(deps, c.get("principal"), c.req.param("siteId")),
      }),
    )
    .get(`${base}/:slug`, async (c) => {
      const { siteId, slug } = c.req.param();
      return c.json({
        customSection: await getCustomSection(deps, c.get("principal"), siteId, slug),
      });
    })
    .put(`${base}/:slug`, async (c) => {
      const { siteId, slug } = c.req.param();
      const body = (await readJson(c)) as Record<string, unknown>;
      const saved = await saveCustomSection(deps, c.get("principal"), siteId, {
        ...(body as Omit<Parameters<typeof saveCustomSection>[3], "slug">),
        slug,
      });
      return c.json(saved, saved.customSection.revision === 1 ? 201 : 200);
    })
    .delete(`${base}/:slug`, async (c) => {
      const { siteId, slug } = c.req.param();
      await deleteCustomSection(deps, c.get("principal"), siteId, slug);
      return c.body(null, 204);
    });
}
