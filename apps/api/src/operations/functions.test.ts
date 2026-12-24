import { createDb } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { pino } from "pino";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  fakeSandbox,
  keyPrincipal,
  seedWorkspace,
  testServices,
} from "../../test/support";
import { createRenderCache } from "../services/custom-render";
import type { ServiceDeps } from "../services/deps";
import { agentFunctions, callError, callFunction } from "./functions";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
const logger = pino({ level: "silent" });
let workspaceId = "";

beforeAll(async () => {
  await truncateAll(db);
  workspaceId = await seedWorkspace(db, "functions");
});
afterAll(() => close());

/** Calls functions as an agent's key: each answers its value, or `{ error }` when it is refused. */
const caller =
  (services: Partial<ServiceDeps> = {}) =>
  async <T>(name: string, input: Record<string, unknown>): Promise<T> => {
    const operation = agentFunctions.get(name);
    if (!operation) throw new Error(`No function ${name}`);
    const principal = keyPrincipal(workspaceId, allScopes);
    try {
      const ctx = { deps: testServices(db, services), principal, logger };
      return (await callFunction(operation, ctx, input)) as T;
    } catch (error) {
      return { error: callError(error, name, logger) } as T;
    }
  };

type Created = { site: { id: string }; pages: { id: string; path: string; revision: number }[] };

it("answers a new site with its home page, and wrong props with their place in the input", async () => {
  const call = caller();
  const { site, pages } = await call<Created>("createSite", { name: "Frisør Bryggen" });
  expect(pages).toMatchObject([{ path: "/", revision: 1 }]);
  const refused = await call("addSection", {
    siteId: site.id,
    pageId: pages[0]?.id,
    revision: 1,
    section: { type: "hero", props: { heading: 42 } },
  });
  expect(refused).toMatchObject({
    error: {
      code: "invalid_props",
      details: { issues: [{ path: ["section", "props", "heading"] }] },
      hint: expect.stringContaining("getSectionTypes"),
    },
  });
});

it("changes the props an agent sends of a section and keeps the others", async () => {
  const call = caller();
  const { site, pages } = await call<Created>("createSite", { name: "Kafé Kroken" });
  const at = { siteId: site.id, pageId: pages[0]?.id };
  const { sectionId } = await call<{ sectionId: string }>("addSection", {
    ...at,
    revision: 1,
    section: { type: "map", props: { heading: "Finn oss", zoom: 12 } },
  });
  await call("updateSection", { ...at, sectionId, revision: 2, props: { zoom: 16 } });
  expect(await call("getPage", at)).toMatchObject({
    page: { sections: [{ props: { heading: "Finn oss", zoom: 16 } }] },
  });
});

it("reports a list sent as text once, at its path", async () => {
  const sections = JSON.stringify([{ type: "hero", props: { heading: "Velkommen inn" } }]).repeat(
    3,
  );
  const refused = await caller()<{ error: { message: string } }>("setPageSections", {
    siteId: "site",
    pageId: "page",
    revision: 1,
    sections,
  });
  expect(refused.error.message.match(/sections: /g)).toHaveLength(1);
});

it("answers a custom section that does not compile with the sandbox's diagnostics", async () => {
  const sandbox = fakeSandbox();
  const diagnostics = [{ stage: "imports" as const, message: "Import of fs", line: 1, column: 16 }];
  sandbox.compile.mockResolvedValue({ ok: false, diagnostics });
  const call = caller({ customSections: { sandbox, cache: createRenderCache() } });
  const { site } = await call<Created>("createSite", { name: "Bakeriet" });
  const refused = await call("saveCustomSection", {
    siteId: site.id,
    slug: "board",
    name: "Board",
    fields: { title: { kind: "text", label: "Title" } },
    source: 'import fs from "fs";',
  });
  expect(refused).toMatchObject({
    error: { code: "invalid_custom_section", details: { diagnostics } },
  });
});

it("adds a domain and guides it from DNS records to primary", async () => {
  const txt = new Map<string, string[][]>();
  const call = caller({
    domains: {
      reservedDomains: [],
      dnsTarget: "edge.webforge.test",
      resolveTxt: async (name) => txt.get(name) ?? [],
    },
  });
  const { site } = await call<Created>("createSite", { name: "Rana Ent" });
  type Answer = {
    domain: { id: string; records: { type: string; name: string; value: string }[] };
  };
  const added = await call<Answer>("addDomain", { siteId: site.id, hostname: "www.ranaent.no" });
  expect(added.domain).toMatchObject({
    status: "pending",
    records: [
      { type: "CNAME", name: "www.ranaent.no", value: "edge.webforge.test" },
      { type: "TXT", name: "_forge-verify.www.ranaent.no" },
    ],
    next: { action: "create_dns_records" },
  });

  const ownership = added.domain.records.find((record) => record.type === "TXT");
  txt.set(ownership?.name ?? "", [[ownership?.value ?? ""]]);
  const checked = await call("checkDomain", { siteId: site.id, domainId: added.domain.id });
  expect(checked).toMatchObject({
    domain: { status: "active", next: { action: "make_primary" } },
  });
});

it("books, moves and cancels for a customer, and asks whether to e-mail them", async () => {
  const call = caller({ clock: { now: () => new Date("2030-01-01T08:00:00Z") } });
  const { site } = await call<Created>("createSite", { name: "Klipp og Kaffe" });
  const siteId = site.id;
  const { service } = await call<{ service: { id: string } }>("createBookingService", {
    siteId,
    name: "Klipp",
    durationMinutes: 60,
  });
  const { employee } = await call<{ employee: { id: string } }>("createBookingEmployee", {
    siteId,
    name: "Kari",
    serviceIds: [service.id],
    hours: { weekly: { monday: [{ opens: "09:00", closes: "11:00" }] } },
  });
  const freeStarts = async () => {
    const { days } = await call<{ days: { slots: { startsAt: string }[] }[] }>("listBookingSlots", {
      siteId,
      serviceId: service.id,
      from: "2030-01-07",
      to: "2030-01-07",
    });
    return days.flatMap((day) => day.slots.map((slot) => slot.startsAt));
  };
  const [first = "", ...later] = await freeStarts();
  const last = later.at(-1) ?? "";
  expect([first, last]).toEqual(["2030-01-07T08:00:00.000Z", "2030-01-07T09:00:00.000Z"]);

  const wanted = {
    siteId,
    serviceId: service.id,
    employeeId: employee.id,
    startsAt: first,
    customer: { name: "Ola", email: "ola@example.com" },
  };
  expect(await call("createBooking", wanted)).toMatchObject({
    error: { code: "validation_failed", message: expect.stringContaining("notify") },
  });
  const book = { ...wanted, notify: false };
  const { booking } = await call<{ booking: { id: string } }>("createBooking", book);
  expect(booking).toMatchObject({ status: "confirmed", startsAt: first });
  expect(await call("createBooking", book)).toMatchObject({ error: { code: "slot_taken" } });

  const change = { siteId, bookingId: booking.id, notify: false };
  expect(await call("updateBooking", { ...change, startsAt: last })).toMatchObject({
    booking: { status: "confirmed", startsAt: last },
  });
  expect(await call("updateBooking", { ...change, status: "cancelled" })).toMatchObject({
    booking: { status: "cancelled" },
  });
  expect(await freeStarts()).toEqual([first, ...later]);
  expect(await call("listBookings", { siteId, status: ["requested", "cancelled"] })).toMatchObject({
    total: 1,
    items: [{ id: booking.id }],
  });
});
