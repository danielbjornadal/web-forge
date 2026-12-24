import { createDb } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { pino } from "pino";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  apiTestDatabaseUrl,
  seedSite,
  seedWorkspace,
  testAuth,
  testServices,
} from "../../../test/support";
import { createApp } from "../../app";
import { createApiKey } from "../../auth/api-keys";
import { createScreenshotLink, SCREENSHOT_LINK_TTL_SECONDS } from "../../services/screenshot-links";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
let secret: string;
let adminSecret: string;
let bookingSecret: string;
let siteId: string;

beforeAll(async () => {
  await truncateAll(db);
  const workspaceId = await seedWorkspace(db, "routes");
  ({ secret } = await createApiKey(
    db,
    { kind: "system", name: "test" },
    { workspaceId, name: "test", scopes: ["sites:read"] },
  ));
  ({ secret: adminSecret } = await createApiKey(
    db,
    { kind: "system", name: "test" },
    { workspaceId, name: "admin", scopes: ["sites:read", "workspace:admin"] },
  ));
  ({ secret: bookingSecret } = await createApiKey(
    db,
    { kind: "system", name: "test" },
    { workspaceId, name: "bookings", scopes: ["bookings"] },
  ));
  ({ siteId } = await seedSite(db, workspaceId, "routes-site"));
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

it.each([
  { name: "a key that may manage members", admin: true, status: 201 },
  { name: "a key that may only read", admin: false, status: 403 },
])("creating a claim link with $name answers $status", async ({ admin, status }) => {
  const app = createApp({
    logger: pino({ level: "silent" }),
    readiness: {},
    services: testServices(db),
    auth: testAuth(),
  });
  const response = await app.request(`/v1/sites/${siteId}/claim-links`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${admin ? adminSecret : secret}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ email: "owner@example.com", ttlDays: 7 }),
  });
  expect(response.status).toBe(status);
  if (status === 201) {
    expect(await response.json()).toMatchObject({
      url: expect.stringContaining("/claim#"),
      claimLink: { email: "owner@example.com", status: "active" },
    });
  }
});

it.each([
  { name: "a live link, without a key", later: 0, id: (id: string) => id, status: 200 },
  {
    name: "an expired link",
    later: SCREENSHOT_LINK_TTL_SECONDS,
    id: (id: string) => id,
    status: 404,
  },
  {
    name: "a link with a later expiry written in",
    later: 0,
    id: (id: string) => id.replace(/^\d{10}/, "9999999999"),
    status: 404,
  },
  { name: "a malformed id", later: 0, id: () => "not-an-id", status: 404 },
])("serves a shared screenshot: $name answers $status", async ({ later, id, status }) => {
  let now = new Date("2026-12-08T08:00:00Z");
  const services = testServices(db, { clock: { now: () => now } });
  const app = createApp({
    logger: pino({ level: "silent" }),
    readiness: {},
    services,
    auth: testAuth(),
  });
  const { url } = await createScreenshotLink(services, {
    baseUrl: "http://localhost/v1/screenshots/",
    shot: { data: Buffer.from("webp bytes"), mimeType: "image/webp" },
    viewport: "desktop",
  });
  now = new Date(now.getTime() + later * 1000);
  const [, , , shared, file] = new URL(url).pathname.split("/");

  const response = await app.request(`/v1/screenshots/${id(shared ?? "")}/${file}`);

  expect(response.status).toBe(status);
  if (status === 200) {
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe("webp bytes");
  }
});

it("serves a defined function with its input from the path, the query and the body", async () => {
  const app = createApp({
    logger: pino({ level: "silent" }),
    readiness: {},
    services: testServices(db),
    auth: testAuth(),
  });
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await app.request(`/v1/sites/${siteId}/customers${path}`, {
      method,
      headers: { authorization: `Bearer ${bookingSecret}`, "content-type": "application/json" },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text === "" ? null : JSON.parse(text) };
  };

  const created = await send("POST", "", { name: "Kari", tags: ["VIP"] });
  expect(created).toMatchObject({ status: 201, body: { customer: { name: "Kari" } } });
  const other = (await send("POST", "", { name: "Ola" })).body.customer.id;
  const id = created.body.customer.id;

  expect(await send("GET", "?q=kari&limit=1")).toMatchObject({
    body: { items: [{ id }], total: 1 },
  });
  expect(await send("GET", "/tags")).toMatchObject({ body: { tags: [{ tag: "VIP" }] } });
  // The path names the customer; a body cannot name another.
  expect(await send("PATCH", `/${id}`, { customerId: other, name: "Per" })).toMatchObject({
    status: 400,
    body: { error: { code: "validation_failed" } },
  });
  expect(await send("DELETE", `/${id}`)).toEqual({ status: 204, body: null });
  expect(await send("GET", `/${id}`)).toMatchObject({ status: 404 });
  expect(await send("GET", `/${other}`)).toMatchObject({ body: { customer: { name: "Ola" } } });
});
