import { createDb, customers, eq, pages } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { pino } from "pino";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  fakeSandbox,
  seedSite,
  seedWorkspace,
  testAuth,
  testServices,
} from "../../test/support";
import { createApp } from "../app";
import { createApiKey } from "../auth/api-keys";
import type { Scope } from "../auth/principal";
import { createRenderCache } from "../services/custom-render";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
let secret: string;
let withoutBookings: string;
let siteId: string;
/** At a fixed time, with files that outlive a request. */
const services = testServices(db, { clock: { now: () => new Date("2030-01-01T08:00:00Z") } });

const app = (deps = testServices(db)) =>
  createApp({
    logger: pino({ level: "silent" }),
    readiness: {},
    services: deps,
    auth: testAuth(),
    mcp: { allowedHosts: ["localhost"], screenshot: null },
  });

/** An MCP client that reaches the app in process, as a key holder on localhost. */
async function connect(key: string, deps = testServices(db)) {
  const forge = app(deps);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${key}`, host: "localhost" } },
      fetch: async (url, init) => forge.request(new Request(url, init)),
    }),
  );
  return client;
}

/** The structured result of a successful call, or `{ error }` with the parsed error of a failed one. */
async function call<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) {
    const [first] = result.content as { type: string; text: string }[];
    return { error: JSON.parse(first?.text ?? "{}") } as T;
  }
  return result.structuredContent as T;
}

beforeAll(async () => {
  await truncateAll(db);
  const workspaceId = await seedWorkspace(db, "mcp");
  ({ siteId } = await seedSite(db, workspaceId, "mcp-site"));
  const key = (name: string, scopes: Scope[]) =>
    createApiKey(db, { kind: "system", name: "test" }, { workspaceId, name, scopes });
  ({ secret } = await key("agent", allScopes));
  ({ secret: withoutBookings } = await key(
    "builder",
    allScopes.filter((scope) => scope !== "bookings"),
  ));
});
afterAll(() => close());

it("refuses a request without a bearer key before MCP runs", async () => {
  const response = await app().request("http://localhost/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", host: "localhost" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  expect(response.status).toBe(401);
  expect(response.headers.get("www-authenticate")).toMatch(/^Bearer /);
});

it.each([
  {
    file: "photo.png",
    bytes: () =>
      sharp({ create: { width: 2000, height: 1000, channels: 3, background: "#c33" } })
        .png()
        .toBuffer(),
    shown: { type: "image", mimeType: "image/webp" },
  },
  {
    file: "data.json",
    bytes: async () => Buffer.from('{"open":true}'),
    shown: { type: "text", text: '{"open":true}' },
  },
])("shows what $file holds", async ({ file, bytes, shown }) => {
  const client = await connect(secret, services);
  const { media } = await call<{ media: { id: string } }>(client, "forge_upload_media", {
    siteId,
    filename: file,
    data: (await bytes()).toString("base64"),
  });
  const result = await client.callTool({
    name: "forge_get_media",
    arguments: { siteId, mediaId: media.id },
  });
  expect(result.content[0]).toMatchObject(shown);
  await client.close();
});

it.each([
  { name: "deleteCustomer", key: () => secret, answer: { result: null } },
  {
    name: "deleteCustomer",
    key: () => withoutBookings,
    answer: { error: { code: "forbidden", details: { scope: "bookings" } } },
  },
  { name: "getCustomer", key: () => secret, answer: { error: { code: "not_confirm" } } },
  { name: "dropTables", key: () => secret, answer: { error: { code: "unknown_function" } } },
])("confirms $name with $answer", async ({ name, key, answer }) => {
  const [customer] = await db.insert(customers).values({ siteId, name: "Ola" }).returning();
  const client = await connect(key());
  const input = { siteId, customerId: customer?.id };
  expect(await call(client, "forge_confirm", { function: name, input })).toMatchObject(answer);
  const left = await db
    .select()
    .from(customers)
    .where(eq(customers.id, input.customerId ?? ""));
  expect(left).toHaveLength("result" in answer ? 0 : 1);
  await client.close();
});

it("runs a script for the key and says how often it called each function", async () => {
  const sandbox = fakeSandbox();
  const input = JSON.stringify({ siteId });
  sandbox.startScript.mockResolvedValue({
    id: "script",
    step: { state: "paused", calls: [{ id: 1, name: "listPages", input }] },
  });
  sandbox.answerScript.mockResolvedValue({ state: "finished", result: '["/"]' });
  const client = await connect(
    secret,
    testServices(db, { customSections: { sandbox, cache: createRenderCache() } }),
  );
  expect(await call(client, "forge_read", { code: "async () => {}" })).toEqual({
    result: ["/"],
    calls: { listPages: 1 },
  });
  await client.close();
});

it("answers why a failed script's call was refused, with the details its hint is about", async () => {
  const [page] = await db.select().from(pages).where(eq(pages.siteId, siteId));
  const sandbox = fakeSandbox();
  const input = JSON.stringify({ siteId, pageId: page?.id, revision: 99, title: "Hjem" });
  sandbox.startScript.mockResolvedValue({
    id: "script",
    step: { state: "paused", calls: [{ id: 1, name: "updatePage", input }] },
  });
  sandbox.answerScript.mockResolvedValue({
    state: "failed",
    code: "runtime_error",
    message: "revision_conflict",
  });
  const client = await connect(
    secret,
    testServices(db, { customSections: { sandbox, cache: createRenderCache() } }),
  );
  expect(await call(client, "forge_write", { code: "async () => {}" })).toMatchObject({
    error: {
      code: "script_failed",
      details: { calls: [{ ok: false, details: { currentRevision: page?.revision } }] },
    },
  });
  await client.close();
});
