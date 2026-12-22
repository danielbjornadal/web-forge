import { createDb, siteMembers } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { pino } from "pino";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  apiTestDatabaseUrl,
  seedSession,
  seedSite,
  seedWorkspace,
  testAuth,
  testServices,
  testStudioOrigin,
} from "../../test/support";
import { createApp } from "../app";
import { createApiKey } from "./api-keys";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
const app = createApp({
  logger: pino({ level: "silent" }),
  readiness: {},
  services: testServices(db),
  auth: testAuth(),
});

const credentials = { bearer: "", session: "", expired: "", tooOld: "", siteId: "" };

beforeAll(async () => {
  await truncateAll(db);
  const workspaceId = await seedWorkspace(db, "middleware");
  credentials.siteId = (await seedSite(db, workspaceId, "middleware")).siteId;
  const { secret } = await createApiKey(
    db,
    { kind: "system", name: "test" },
    { workspaceId, name: "test", scopes: ["sites:read", "sites:write"] },
  );
  credentials.bearer = `Bearer ${secret}`;
  const owner = await seedSession(db, "owner@example.com");
  await db
    .insert(siteMembers)
    .values({ siteId: credentials.siteId, userId: owner.userId, roles: ["owner"] });
  credentials.session = owner.cookie;
  credentials.expired = (
    await seedSession(db, "gone@example.com", { expiresAt: new Date(Date.now() - 1000) })
  ).cookie;
  credentials.tooOld = (
    await seedSession(db, "old@example.com", { createdAt: new Date(Date.now() - 90 * 86_400_000) })
  ).cookie;
});
afterAll(() => close());

type Auth =
  | "bearer"
  | "bearer and session"
  | "session"
  | "none"
  | "expired session"
  | "session of 90 days, renewed since";

function authHeaders(auth: Auth): Record<string, string> {
  switch (auth) {
    case "bearer":
      return { authorization: credentials.bearer };
    case "bearer and session":
      return { authorization: credentials.bearer, cookie: credentials.session };
    case "session":
      return { cookie: credentials.session };
    case "expired session":
      return { cookie: credentials.expired };
    case "session of 90 days, renewed since":
      return { cookie: credentials.tooOld };
    case "none":
      return {};
  }
}

const requests = {
  GET: { method: "GET", headers: {} },
  "POST with header": {
    method: "POST",
    headers: { "x-forge-studio": "1", origin: testStudioOrigin },
  },
  "POST without header": { method: "POST", headers: {} },
  "POST with foreign Origin": {
    method: "POST",
    headers: { "x-forge-studio": "1", origin: "https://evil.example" },
  },
} as const;

const expected: Record<Auth, [number, number, number, number]> = {
  bearer: [200, 201, 201, 201],
  "bearer and session": [200, 201, 201, 201],
  session: [200, 201, 403, 403],
  none: [401, 401, 401, 401],
  "expired session": [401, 401, 401, 401],
  "session of 90 days, renewed since": [401, 401, 401, 401],
};

const rows = Object.entries(expected).flatMap(([auth, statuses]) =>
  Object.keys(requests).map((request, i) => ({
    auth: auth as Auth,
    request: request as keyof typeof requests,
    status: statuses[i],
  })),
);

it.each(rows)("$auth, $request: $status", async ({ auth, request, status }) => {
  const { method, headers } = requests[request];
  const path =
    method === "GET"
      ? `/v1/sites/${credentials.siteId}`
      : `/v1/sites/${credentials.siteId}/preview-links`;
  const response = await app.request(path, {
    method,
    headers: { ...authHeaders(auth), ...headers, "content-type": "application/json" },
    ...(method === "POST" ? { body: "{}" } : {}),
  });
  expect(response.status).toBe(status);
  if (status === 403)
    expect(await response.json()).toMatchObject({ error: { code: "csrf_refused" } });
});

it.each([
  { auth: "session" as const, status: 200 },
  { auth: "bearer" as const, status: 403 },
  { auth: "none" as const, status: 401 },
])("/v1/me with $auth: $status", async ({ auth, status }) => {
  const response = await app.request("/v1/me", { headers: authHeaders(auth) });
  expect(response.status).toBe(status);
  if (status === 200)
    expect(await response.json()).toMatchObject({
      user: { email: "owner@example.com" },
      isPlatformAdmin: false,
      sites: [{ id: credentials.siteId, roles: ["owner"], status: "draft" }],
    });
});
