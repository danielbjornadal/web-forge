import { createDb } from "@forge/db";
import { pino } from "pino";
import { afterAll, expect, it } from "vitest";
import { apiTestDatabaseUrl, testAuth, testServices } from "../../test/support";
import { createApp } from "../app";
import type { ReadinessCheck } from "../services/readiness";

const ok: ReadinessCheck = async () => {};
const failing: ReadinessCheck = async () => {
  throw new Error("connection refused");
};

const database = createDb(apiTestDatabaseUrl(), { max: 1 });
afterAll(() => database.close());

it.each([
  { name: "every dependency answers", database: ok, status: 200, body: { status: "ready" } },
  {
    name: "the database check fails",
    database: failing,
    status: 503,
    body: { status: "not_ready", checks: { database: "failed", storage: "ok" } },
  },
])("/readyz when $name", async ({ database: check, status, body }) => {
  const app = createApp({
    logger: pino({ level: "silent" }),
    readiness: { database: check, storage: ok },
    services: testServices(database.db),
    auth: testAuth(),
  });
  const response = await app.request("/readyz");
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject(body);
});
