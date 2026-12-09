import { createDb, eq, sites } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { pino } from "pino";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  fakeCloudflare,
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

it("answers a list sent as a JSON string with one issue at its path", async () => {
  const client = await connect(secret);
  const sections = JSON.stringify([
    { type: "hero", props: { heading: "Velkommen til Frisør Bryggen" } },
    { type: "text", props: { heading: "Om oss" } },
  ]);
  expect(sections.length).toBeGreaterThan(100);

  const refused = await call<{ error: unknown }>(client, "forge_set_page_sections", {
    siteId: "site",
    pageId: "page",
    revision: 1,
    sections,
  });
  expect(refused.error).toMatchObject({
    code: "validation_failed",
    details: [expect.objectContaining({ path: ["sections"] })],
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

it("adds a domain of a claimed site and guides it from DNS records to primary", async () => {
  const cloudflare = fakeCloudflare();
  const txt = new Map<string, string[][]>();
  const client = await connect(
    secret,
    testServices(db, {
      domains: {
        reservedDomains: [],
        cloudflare,
        managedDns: null,
        resolveTxt: async (name) => txt.get(name) ?? [],
      },
    }),
  );
  const created = await call<Created>(client, "forge_create_site", { name: "Rana Ent" });
  await db.update(sites).set({ status: "claimed" }).where(eq(sites.id, created.site.id));

  type Answer = {
    domain: {
      id: string;
      status: string;
      records: { type: string; name: string; value: string; required: boolean }[];
      next: { action: string };
    };
  };
  const added = await call<Answer>(client, "forge_add_domain", {
    siteId: created.site.id,
    hostname: "www.ranaent.no",
  });
  expect(added.domain).toMatchObject({
    status: "pending",
    records: [
      { type: "CNAME", name: "www.ranaent.no", value: "customers.sites.test", required: true },
      { type: "TXT", name: "_forge-verify.www.ranaent.no", required: true },
    ],
    next: { action: "create_dns_records" },
  });

  const ownership = added.domain.records.find((r) => r.type === "TXT");
  txt.set(ownership?.name ?? "", [[ownership?.value ?? ""]]);
  cloudflare.set("www.ranaent.no", "active", "active");
  const checked = await call<Answer>(client, "forge_check_domain", {
    siteId: created.site.id,
    domainId: added.domain.id,
  });
  expect(checked.domain).toMatchObject({ status: "active", next: { action: "make_primary" } });
  await client.close();
});
