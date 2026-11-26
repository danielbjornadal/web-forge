import { Hono } from "hono";
import type { AppEnv } from "../env";
import type { Shooter } from "../shooter";

const READINESS_TIMEOUT_MS = 5000;

/** `/healthz`: the process answers. `/readyz`: the browser runs and opens a context. */
export function healthRoutes(shooter: Shooter) {
  return new Hono<AppEnv>()
    .get("/healthz", (c) => c.json({ status: "ok" }))
    .get("/readyz", async (c) => {
      try {
        await shooter.check(AbortSignal.timeout(READINESS_TIMEOUT_MS));
        return c.json({ status: "ready", checks: { browser: "ok" } });
      } catch (err) {
        c.get("logger").warn({ check: "browser", err }, "Readiness check failed");
        return c.json({ status: "not_ready", checks: { browser: "failed" } }, 503);
      }
    });
}
