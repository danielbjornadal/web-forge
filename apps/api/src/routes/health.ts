import { Hono } from "hono";
import type { AppEnv } from "../env";
import { checkReadiness, type ReadinessCheck } from "../services/readiness";

const READINESS_TIMEOUT_MS = 2000;

/** `/healthz`: the process answers. `/readyz`: the database and the storage bucket answer too. */
export function healthRoutes(readiness: Record<string, ReadinessCheck>) {
  return new Hono<AppEnv>()
    .get("/healthz", (c) => c.json({ status: "ok" }))
    .get("/readyz", async (c) => {
      const report = await checkReadiness(readiness, READINESS_TIMEOUT_MS);
      for (const [check, err] of Object.entries(report.failures))
        c.get("logger").warn({ check, err }, "Readiness check failed");
      return c.json(
        { status: report.ready ? "ready" : "not_ready", checks: report.checks },
        report.ready ? 200 : 503,
      );
    });
}
