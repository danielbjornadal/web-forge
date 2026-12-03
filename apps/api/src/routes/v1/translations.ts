import { Hono } from "hono";
import type { AppEnv } from "../../env";
import type { ServiceDeps } from "../../services/deps";
import {
  getTranslations,
  type UpdateTranslationsInput,
  updateTranslations,
} from "../../services/translations";
import { readJson } from "./http";

export function translationRoutes(deps: ServiceDeps) {
  const base = "/sites/:siteId/translations";
  return new Hono<AppEnv>()
    .get(base, async (c) =>
      c.json(await getTranslations(deps, c.get("principal"), c.req.param("siteId"))),
    )
    .patch(base, async (c) =>
      c.json(
        await updateTranslations(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          (await readJson(c)) as UpdateTranslationsInput,
        ),
      ),
    );
}
