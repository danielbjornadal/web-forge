import { createDb } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { pino } from "pino";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  fakeSandbox,
  seedWorkspace,
  testAuth,
  testServices,
} from "../../test/support";
import { createApp } from "../app";
import { createApiKey } from "../auth/api-keys";
import { createRenderCache } from "../services/custom-render";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
let secret: string;

const app = (services = testServices(db)) =>
  createApp({
    logger: pino({ level: "silent" }),
    readiness: {},
    services,
    auth: testAuth(),
    mcp: { allowedHosts: ["localhost"], sitesBaseUrl: "http://localhost:3200", screenshot: null },
  });

/** An MCP client that reaches the app in process, as a key holder on localhost. */
async function connect(key: string, services = testServices(db)) {
  const forge = app(services);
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

type Created = { site: { id: string }; homePage: { id: string } };

beforeAll(async () => {
  await truncateAll(db);
  const workspaceId = await seedWorkspace(db, "mcp");
  ({ secret } = await createApiKey(
    db,
    { kind: "system", name: "test" },
    { workspaceId, name: "agent", scopes: allScopes },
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

it("lists the tools and builds a site through them", async () => {
  const client = await connect(secret);
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toEqual(
    expect.arrayContaining([
      "forge_get_guide",
      "forge_list_templates",
      "forge_list_section_types",
      "forge_get_section_type",
    ]),
  );

  const created = await call<Created>(client, "forge_create_site", { name: "Frisør Bryggen" });
  const site = await call<{ pages: unknown[] }>(client, "forge_get_site", {
    siteId: created.site.id,
  });
  expect(site.pages).toEqual([
    expect.objectContaining({ id: created.homePage.id, path: "/", revision: 1 }),
  ]);

  const refused = await call<{ error: unknown }>(client, "forge_add_section", {
    siteId: created.site.id,
    pageId: created.homePage.id,
    revision: 1,
    section: { type: "hero", props: { heading: 42 } },
  });
  expect(refused.error).toMatchObject({
    code: "invalid_props",
    details: { issues: [expect.objectContaining({ path: ["section", "props", "heading"] })] },
  });
  await client.close();
});

it("answers a custom section that does not compile with the sandbox's diagnostics", async () => {
  const sandbox = fakeSandbox();
  const diagnostics = [{ stage: "imports" as const, message: "Import of fs", line: 1, column: 16 }];
  sandbox.compile.mockResolvedValue({ ok: false, diagnostics });
  const client = await connect(
    secret,
    testServices(db, { customSections: { sandbox, cache: createRenderCache() } }),
  );
  const created = await call<Created>(client, "forge_create_site", { name: "Bakeriet" });

  const refused = await call<{ error: unknown }>(client, "forge_save_custom_section", {
    siteId: created.site.id,
    slug: "board",
    name: "Board",
    fields: { title: { kind: "text", label: "Title" } },
    source: 'import fs from "fs";',
  });
  expect(refused.error).toMatchObject({ code: "invalid_custom_section", details: { diagnostics } });
  await client.close();
});
