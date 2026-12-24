import { createDb, customers, eq } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { pino } from "pino";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
import type { Scope } from "../auth/principal";
import { createRenderCache } from "../services/custom-render";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
let secret: string;
let withoutBookings: string;
/** At a fixed time, with files that outlive a request. */
const services = testServices(db, { clock: { now: () => new Date("2030-01-01T08:00:00Z") } });

const app = (deps = testServices(db)) =>
  createApp({
    logger: pino({ level: "silent" }),
    readiness: {},
    services: deps,
    auth: testAuth(),
    mcp: { allowedHosts: ["localhost"], sitesBaseUrl: "http://localhost:3200", screenshot: null },
  });

/** An MCP client that reaches the app in process, as a key holder on localhost. */
async function connect(key: string, deps = testServices(db), query = "") {
  const forge = app(deps);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://localhost/mcp${query}`), {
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

it("adds a domain and guides it from DNS records to primary", async () => {
  const txt = new Map<string, string[][]>();
  const client = await connect(
    secret,
    testServices(db, {
      domains: {
        reservedDomains: [],
        dnsTarget: "edge.webforge.test",
        resolveTxt: async (name) => txt.get(name) ?? [],
      },
    }),
  );
  const created = await call<Created>(client, "forge_create_site", { name: "Rana Ent" });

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
      { type: "CNAME", name: "www.ranaent.no", value: "edge.webforge.test", required: true },
      { type: "TXT", name: "_forge-verify.www.ranaent.no", required: true },
    ],
    next: { action: "create_dns_records" },
  });

  const ownership = added.domain.records.find((r) => r.type === "TXT");
  txt.set(ownership?.name ?? "", [[ownership?.value ?? ""]]);
  const checked = await call<Answer>(client, "forge_check_domain", {
    siteId: created.site.id,
    domainId: added.domain.id,
  });
  expect(checked.domain).toMatchObject({ status: "active", next: { action: "make_primary" } });
  await client.close();
});

it("books, moves and cancels for a customer, with a key that has the bookings scope", async () => {
  const client = await connect(secret, services);
  const { site } = await call<Created>(client, "forge_create_site", { name: "Klipp og Kaffe" });
  const { service } = await call<{ service: { id: string } }>(
    client,
    "forge_save_booking_service",
    { siteId: site.id, name: "Klipp", durationMinutes: 60 },
  );
  const { employee } = await call<{ employee: { id: string } }>(
    client,
    "forge_save_booking_employee",
    {
      siteId: site.id,
      name: "Kari",
      serviceIds: [service.id],
      hours: { weekly: { monday: [{ opens: "09:00", closes: "11:00" }] } },
    },
  );

  const freeStarts = async () => {
    const { days } = await call<{ days: { slots: { startsAt: string }[] }[] }>(
      client,
      "forge_list_booking_slots",
      { siteId: site.id, serviceId: service.id, from: "2030-01-07", to: "2030-01-07" },
    );
    return days.flatMap((day) => day.slots.map((slot) => slot.startsAt));
  };
  const [first = "", ...later] = await freeStarts();
  const last = later.at(-1) ?? "";
  expect([first, last]).toEqual(["2030-01-07T08:00:00.000Z", "2030-01-07T09:00:00.000Z"]);

  const wanted = {
    siteId: site.id,
    serviceId: service.id,
    employeeId: employee.id,
    startsAt: first,
    customer: { name: "Ola", email: "ola@example.com" },
  };
  const unsaid = await call<{ error: unknown }>(client, "forge_create_booking", wanted);
  expect(unsaid.error).toMatchObject({
    code: "validation_failed",
    details: [expect.objectContaining({ path: ["notify"] })],
  });

  type Answer = { booking: { id: string; status: string; startsAt: string } };
  const book = { ...wanted, notify: false };
  const { booking } = await call<Answer>(client, "forge_create_booking", book);
  expect(booking).toMatchObject({ status: "confirmed", startsAt: first });
  expect(await call(client, "forge_create_booking", book)).toMatchObject({
    error: { code: "slot_taken" },
  });

  const change = { siteId: site.id, bookingId: booking.id, notify: false };
  expect(await call(client, "forge_update_booking", { ...change, startsAt: last })).toMatchObject({
    booking: { status: "confirmed", startsAt: last },
  });
  expect(
    await call(client, "forge_update_booking", { ...change, status: "cancelled" }),
  ).toMatchObject({ booking: { status: "cancelled" } });
  expect(await freeStarts()).toEqual([first, ...later]);
  expect(
    await call(client, "forge_list_bookings", {
      siteId: site.id,
      status: ["requested", "cancelled"],
    }),
  ).toMatchObject({ total: 1, bookings: [{ id: booking.id }] });
  await client.close();

  const builder = await connect(withoutBookings, services);
  expect(await call(builder, "forge_list_bookings", { siteId: site.id })).toMatchObject({
    error: { code: "forbidden", details: { reason: "missing_scope", scope: "bookings" } },
  });
  await builder.close();
});

it("refuses a customer change without a detail instead of failing", async () => {
  const client = await connect(secret, services);
  const { site } = await call<Created>(client, "forge_create_site", { name: "Kunder" });
  const { customer } = await call<{ customer: { id: string } }>(client, "forge_save_customer", {
    siteId: site.id,
    name: "Ola",
  });
  const refused = await call(client, "forge_save_customer", {
    siteId: site.id,
    customerId: customer.id,
  });
  expect(refused).toMatchObject({ error: { code: "validation_failed" } });
  await client.close();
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
  const { site } = await call<Created>(client, "forge_create_site", { name: file });
  const { media } = await call<{ media: { id: string } }>(client, "forge_upload_media", {
    siteId: site.id,
    filename: file,
    data: (await bytes()).toString("base64"),
  });
  const result = await client.callTool({
    name: "forge_get_media",
    arguments: { siteId: site.id, mediaId: media.id },
  });
  expect(result.content[0]).toMatchObject(shown);
  await client.close();
});

describe("forge_confirm", () => {
  const sandbox = { sandbox: fakeSandbox(), cache: createRenderCache() };
  const seedCustomer = async () => {
    const client = await connect(secret, services);
    const { site } = await call<Created>(client, "forge_create_site", { name: "Bekreft" });
    const { customer } = await call<{ customer: { id: string } }>(client, "forge_save_customer", {
      siteId: site.id,
      name: "Ola",
    });
    await client.close();
    return { siteId: site.id, customerId: customer.id };
  };

  it.each([
    { name: "deleteCustomer", key: () => secret, answer: { result: null } },
    {
      name: "deleteCustomer",
      key: () => withoutBookings,
      answer: { error: { code: "forbidden", details: { scope: "bookings" } } },
    },
    { name: "getCustomer", key: () => secret, answer: { error: { code: "not_confirm" } } },
    { name: "dropTables", key: () => secret, answer: { error: { code: "unknown_function" } } },
  ])("answers $name with $answer", async ({ name, key, answer }) => {
    const input = await seedCustomer();
    const deps = testServices(db, { customSections: sandbox });
    const client = await connect(key(), deps, "?tools=code");
    expect(await call(client, "forge_confirm", { function: name, input })).toMatchObject(answer);
    const left = await db.select().from(customers).where(eq(customers.id, input.customerId));
    expect(left).toHaveLength("result" in answer ? 0 : 1);
    await client.close();
  });
});
