import { Hono } from "hono";
import type { AppEnv } from "../../env";
import { getAttention, mailWorks } from "../../services/attention/attention";
import type { ServiceDeps } from "../../services/deps";

export function attentionRoutes(deps: ServiceDeps) {
  return new Hono<AppEnv>().get("/attention", async (c) =>
    c.json(await getAttention(deps, c.get("principal"))),
  );
}

/**
 * `/status`, for an uptime monitor outside the cluster: `503` when the database does not answer
 * or no e-mail leaves the forge, which an e-mail could not report. It takes no key and says
 * nothing about any site.
 */
export function statusRoutes(deps: ServiceDeps) {
  return new Hono<AppEnv>().get("/status", async (c) => {
    const email = await mailWorks(deps.db, deps.clock.now()).catch((err: unknown) => {
      c.get("logger").error({ err }, "Reading the status failed");
      return null;
    });
    const checks = { database: email === null ? "failed" : "ok", email: email ? "ok" : "failed" };
    return c.json({ status: email ? "ok" : "failing", checks }, email ? 200 : 503, {
      "cache-control": "no-store",
    });
  });
}
