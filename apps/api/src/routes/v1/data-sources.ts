import { Hono } from "hono";
import type { AppEnv } from "../../env";
import {
  deleteDataSource,
  getDataSource,
  listDataSources,
  refreshDataSource,
  saveDataSource,
} from "../../services/data-sources";
import type { ServiceDeps } from "../../services/deps";
import { readJson } from "./http";

export function dataSourceRoutes(deps: ServiceDeps) {
  const base = "/sites/:siteId/data-sources";
  return new Hono<AppEnv>()
    .get(base, async (c) =>
      c.json({
        dataSources: await listDataSources(deps, c.get("principal"), c.req.param("siteId")),
      }),
    )
    .get(`${base}/:slug`, async (c) => {
      const { siteId, slug } = c.req.param();
      return c.json({ dataSource: await getDataSource(deps, c.get("principal"), siteId, slug) });
    })
    .put(`${base}/:slug`, async (c) => {
      const { siteId, slug } = c.req.param();
      const body = (await readJson(c)) as Record<string, unknown>;
      const dataSource = await saveDataSource(deps, c.get("principal"), siteId, {
        ...(body as Omit<Parameters<typeof saveDataSource>[3], "slug">),
        slug,
      });
      return c.json({ dataSource }, dataSource.revision === 1 ? 201 : 200);
    })
    .post(`${base}/:slug/refresh`, async (c) => {
      const { siteId, slug } = c.req.param();
      return c.json({
        dataSource: await refreshDataSource(deps, c.get("principal"), siteId, slug),
      });
    })
    .delete(`${base}/:slug`, async (c) => {
      const { siteId, slug } = c.req.param();
      await deleteDataSource(deps, c.get("principal"), siteId, slug);
      return c.body(null, 204);
    });
}
