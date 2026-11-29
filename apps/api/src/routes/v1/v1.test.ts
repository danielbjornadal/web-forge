import { createDb } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { pino } from "pino";
import { afterAll, beforeAll, expect, it } from "vitest";
import { apiTestDatabaseUrl, seedWorkspace, testAuth, testServices } from "../../../test/support";
import { createApp } from "../../app";
import { createApiKey } from "../../auth/api-keys";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
let secret: string;

beforeAll(async () => {
  await truncateAll(db);
  const workspaceId = await seedWorkspace(db, "routes");
  ({ secret } = await createApiKey(
    db,
    { kind: "system", name: "test" },
    { workspaceId, name: "test", scopes: ["sites:read"] },
  ));
});
afterAll(() => close());

it.each([
  { name: "a request without a bearer key", auth: false, status: 401, code: "unauthorized" },
  { name: "a site the key cannot see", auth: true, status: 404, code: "not_found" },
])("answers $name with $status $code", async ({ auth, status, code }) => {
  const app = createApp({
    logger: pino({ level: "silent" }),
    readiness: {},
    services: testServices(db),
    auth: testAuth(),
  });
  const response = await app.request("/v1/sites/00000000-0000-4000-8000-000000000000", {
    headers: auth ? { authorization: `Bearer ${secret}` } : {},
  });
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error: { code } });
});
