import { pino } from "pino";
import { expect, it } from "vitest";
import { createApp } from "../app";
import type { ReadinessCheck } from "../services/readiness";

const ok: ReadinessCheck = async () => {};
const failing: ReadinessCheck = async () => {
  throw new Error("connection refused");
};

it.each([
  { name: "every dependency answers", database: ok, status: 200, body: { status: "ready" } },
  {
    name: "the database check fails",
    database: failing,
    status: 503,
    body: { status: "not_ready", checks: { database: "failed", storage: "ok" } },
  },
])("/readyz when $name", async ({ database, status, body }) => {
  const app = createApp({
    logger: pino({ level: "silent" }),
    readiness: { database, storage: ok },
  });
  const response = await app.request("/readyz");
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject(body);
});
