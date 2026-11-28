import { Hono } from "hono";
import type { AppEnv } from "../../env";
import type { ServiceDeps } from "../../services/deps";
import {
  addSection,
  createPage,
  deletePage,
  duplicateSection,
  getPage,
  listPages,
  moveSection,
  removeSection,
  reorderPages,
  updatePage,
  updateSection,
} from "../../services/pages";
import { intQuery, readJson } from "./http";

/** Services validate their input; a route passes the body on as it came. */
type Body<F extends (...args: never[]) => unknown> = Parameters<F>[Parameters<F>["length"] extends 5 ? 4 : 5];

export function pageRoutes(deps: ServiceDeps) {
  return new Hono<AppEnv>()
    .get("/sites/:siteId/pages", async (c) =>
      c.json({ pages: await listPages(deps, c.get("principal"), c.req.param("siteId")) }),
    )
    .post("/sites/:siteId/pages", async (c) => {
      const page = await createPage(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        (await readJson(c)) as Parameters<typeof createPage>[3],
      );
      return c.json({ page }, 201);
    })
    .post("/sites/:siteId/pages/reorder", async (c) => {
      const pages = await reorderPages(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        (await readJson(c)) as Parameters<typeof reorderPages>[3],
      );
      return c.json({ pages });
    })
    .get("/sites/:siteId/pages/:pageId", async (c) =>
      c.json({
        page: await getPage(deps, c.get("principal"), c.req.param("siteId"), c.req.param("pageId")),
      }),
    )
    .patch("/sites/:siteId/pages/:pageId", async (c) => {
      const page = await updatePage(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        c.req.param("pageId"),
        (await readJson(c)) as Body<typeof updatePage>,
      );
      return c.json({ page });
    })
    .delete("/sites/:siteId/pages/:pageId", async (c) => {
      await deletePage(deps, c.get("principal"), c.req.param("siteId"), c.req.param("pageId"));
      return c.body(null, 204);
    })
    .post("/sites/:siteId/pages/:pageId/sections", async (c) => {
      const result = await addSection(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        c.req.param("pageId"),
        (await readJson(c)) as Body<typeof addSection>,
      );
      return c.json(result, 201);
    })
    .patch("/sites/:siteId/pages/:pageId/sections/:sectionId", async (c) => {
      const { siteId, pageId, sectionId } = c.req.param();
      const body = (await readJson(c)) as Parameters<typeof updateSection>[5];
      return c.json(await updateSection(deps, c.get("principal"), siteId, pageId, sectionId, body));
    })
    .post("/sites/:siteId/pages/:pageId/sections/:sectionId/move", async (c) => {
      const { siteId, pageId, sectionId } = c.req.param();
      const body = (await readJson(c)) as Parameters<typeof moveSection>[5];
      return c.json(await moveSection(deps, c.get("principal"), siteId, pageId, sectionId, body));
    })
    .post("/sites/:siteId/pages/:pageId/sections/:sectionId/duplicate", async (c) => {
      const { siteId, pageId, sectionId } = c.req.param();
      const body = (await readJson(c)) as Parameters<typeof duplicateSection>[5];
      const result = await duplicateSection(deps, c.get("principal"), siteId, pageId, sectionId, body);
      return c.json(result, 201);
    })
    .delete("/sites/:siteId/pages/:pageId/sections/:sectionId", async (c) => {
      const { siteId, pageId, sectionId } = c.req.param();
      const revision = intQuery(c, "revision");
      return c.json(
        await removeSection(deps, c.get("principal"), siteId, pageId, sectionId, { revision }),
      );
    });
}
