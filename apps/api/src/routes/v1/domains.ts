import { Hono } from "hono";
import type { AppEnv } from "../../env";
import type { ServiceDeps } from "../../services/deps";
import {
  type AddDomainInput,
  addDomain,
  listDomains,
  refreshDomain,
  removeDomain,
  setPrimaryDomain,
  unsetPrimaryDomain,
} from "../../services/domains";
import { readJson } from "./http";

/** A site's custom domains. */
export function domainRoutes(deps: ServiceDeps) {
  return new Hono<AppEnv>()
    .get("/sites/:siteId/domains", async (c) =>
      c.json(await listDomains(deps, c.get("principal"), c.req.param("siteId"))),
    )
    .post("/sites/:siteId/domains", async (c) => {
      const domain = await addDomain(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        (await readJson(c)) as AddDomainInput,
      );
      return c.json({ domain }, 201);
    })
    .post("/sites/:siteId/domains/:domainId/refresh", async (c) => {
      const domain = await refreshDomain(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        c.req.param("domainId"),
      );
      return c.json({ domain });
    })
    .post("/sites/:siteId/domains/:domainId/primary", async (c) => {
      const domain = await setPrimaryDomain(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        c.req.param("domainId"),
      );
      return c.json({ domain });
    })
    .delete("/sites/:siteId/domains/:domainId/primary", async (c) => {
      const domain = await unsetPrimaryDomain(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        c.req.param("domainId"),
      );
      return c.json({ domain });
    })
    .delete("/sites/:siteId/domains/:domainId", async (c) => {
      await removeDomain(deps, c.get("principal"), c.req.param("siteId"), c.req.param("domainId"));
      return c.body(null, 204);
    });
}
