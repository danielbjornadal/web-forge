import {
  bookingSettings,
  bookings,
  createDb,
  customerNotes,
  customers,
  eq,
  formSubmissions,
  outgoingEmails,
  siteMembers,
  users,
} from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  apiTestDatabaseUrl,
  claimSite,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testServices,
  userPrincipal,
} from "../../../test/support";
import type { Principal } from "../../auth/principal";
import { AppError } from "../../errors";
import type { ServiceDeps } from "../deps";
import { createBooking, listBookings, updateBooking } from "./bookings";
import {
  createCustomer,
  deleteCustomer,
  exportCustomers,
  type ListCustomersQuery,
  listCustomerFields,
  listCustomers,
  listCustomerTags,
  updateCustomer,
} from "./customers";
import { listFeedback } from "./feedback";
import { forgetVisitorAddresses, purgeCustomers, queueBookingReminders } from "./jobs";
import {
  createEmployee,
  createService,
  deleteEmployee,
  deleteService,
  updateBookingSettings,
  updateEmployee,
  updateService,
} from "./setup";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 4 });
let deps: ServiceDeps;
const ids = { workspace: "", site: "", other: "", service: "", employee: "" };
const people: Record<"owner" | "editor" | "staff", Principal> = {} as never;

const outcomeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "allowed",
    (error: unknown) => (error instanceof AppError ? error.code : error),
  );

beforeAll(async () => {
  await truncateAll(db);
  deps = testServices(db);
  ids.workspace = await seedWorkspace(db, "bookings");
  ids.site = (await seedSite(db, ids.workspace, "salong")).siteId;
  ids.other = (await seedSite(db, ids.workspace, "other")).siteId;
  await claimSite(db, ids.site);
  for (const role of ["owner", "editor", "staff"] as const) {
    const email = `${role}@example.com`;
    const [user] = await db
      .insert(users)
      .values({ provider: "test", subject: role, email })
      .returning();
    if (!user) throw new Error("No user");
    await db.insert(siteMembers).values({ siteId: ids.site, userId: user.id, roles: [role] });
    people[role] = userPrincipal(user.id, email);
  }
  const service = await createService(deps, people.owner, ids.site, {
    name: "Klipp",
    durationMinutes: 30,
    bufferMinutes: 15,
  });
  const employee = await createEmployee(deps, people.owner, ids.site, {
    name: "Anna",
    email: "anna@example.com",
    serviceIds: [service.id],
  });
  ids.service = service.id;
  ids.employee = employee.id;
});
beforeEach(async () => {
  await db.delete(customers);
});
afterAll(() => close());

let hour = 0;
/** A start in the future no other test uses. */
const nextStart = () => new Date(Date.UTC(2030, 0, 7, 8) + hour++ * 3_600_000).toISOString();

const book = (principal: Principal, startsAt: string, email = "kari@example.com") =>
  createBooking(deps, principal, ids.site, {
    serviceId: ids.service,
    employeeId: ids.employee,
    startsAt,
    customer: { name: "Kari", email },
  });

it.each([
  { who: "staff", principal: () => people.staff, call: "bookings", expected: "allowed" },
  { who: "an editor", principal: () => people.editor, call: "bookings", expected: "forbidden" },
  {
    who: "a key with bookings",
    principal: () => keyPrincipal(ids.workspace, ["bookings"]),
    call: "customers",
    expected: "allowed",
  },
  {
    who: "a key with sites:write",
    principal: () => keyPrincipal(ids.workspace, ["sites:write"]),
    call: "customers",
    expected: "forbidden",
  },
  { who: "an editor", principal: () => people.editor, call: "tags", expected: "forbidden" },
  { who: "an editor", principal: () => people.editor, call: "fields", expected: "forbidden" },
  { who: "staff", principal: () => people.staff, call: "feedback", expected: "allowed" },
  { who: "an editor", principal: () => people.editor, call: "feedback", expected: "forbidden" },
  { who: "an editor", principal: () => people.editor, call: "setup", expected: "allowed" },
  { who: "staff", principal: () => people.staff, call: "setup", expected: "forbidden" },
  {
    who: "a key with bookings of another site",
    principal: () => keyPrincipal(ids.workspace, ["bookings"], ids.other),
    call: "bookings",
    expected: "not_found",
  },
])("$who calling $call: $expected", async ({ principal, call, expected }) => {
  const calls = {
    bookings: () => listBookings(deps, principal(), ids.site, {}),
    customers: () => listCustomers(deps, principal(), ids.site, {}),
    tags: () => listCustomerTags(deps, principal(), ids.site),
    fields: () => listCustomerFields(deps, principal(), ids.site),
    feedback: () => listFeedback(deps, principal(), ids.site, {}),
    setup: () => updateBookingSettings(deps, principal(), ids.site, { reminderHours: 24 }),
  };
  expect(await outcomeOf(calls[call as keyof typeof calls]())).toBe(expected);
});

it.each([
  { what: "service", remove: deleteService, id: () => ids.service },
  { what: "employee", remove: deleteEmployee, id: () => ids.employee },
])("deleting another site's $what under one's own answers not_found", async ({ remove, id }) => {
  await book(people.owner, nextStart());
  const otherSiteKey = keyPrincipal(ids.workspace, ["sites:write"], ids.other);
  expect(await outcomeOf(remove(deps, otherSiteKey, ids.other, id()))).toBe("not_found");
});

it.each([
  {
    what: "services",
    max: 100,
    create: () => createService(deps, people.owner, ids.other, { name: "X", durationMinutes: 30 }),
  },
  {
    what: "employees",
    max: 50,
    create: () => createEmployee(deps, people.owner, ids.other, { name: "X" }),
  },
])("refuses a site's booking $what beyond $max", async ({ max, create }) => {
  await claimSite(db, ids.other);
  const [owner] = await db.select().from(users).where(eq(users.email, "owner@example.com"));
  await db
    .insert(siteMembers)
    .values({ siteId: ids.other, userId: owner?.id ?? "", roles: ["owner"] })
    .onConflictDoNothing();
  for (let i = 0; i < max; i++) await create();
  expect(await outcomeOf(create())).toBe("conflict");
});

it.each([null, 3])(
  "limits concurrent bookings with window capacity %s",
  async (arrivalWindowCapacity) => {
    const startsAt = nextStart();
    const places = arrivalWindowCapacity ?? 1;
    await updateService(deps, people.owner, ids.site, ids.service, { arrivalWindowCapacity });
    try {
      const outcomes = await Promise.all(
        Array.from({ length: places + 1 }, (_, i) =>
          outcomeOf(book(people.staff, startsAt, `visitor${i}@example.com`)),
        ),
      );
      expect(outcomes.sort()).toEqual([...Array(places).fill("allowed"), "slot_taken"]);
    } finally {
      await updateService(deps, people.owner, ids.site, ids.service, {
        arrivalWindowCapacity: null,
      });
    }
  },
);

it("changes the services an employee does and nothing else of them", async () => {
  const { serviceIds, ...rest } = await updateEmployee(deps, people.owner, ids.site, ids.employee, {
    serviceIds: [],
  });
  expect(serviceIds).toEqual([]);
  expect(rest).toMatchObject({ name: "Anna", email: "anna@example.com" });
  await updateEmployee(deps, people.owner, ids.site, ids.employee, { serviceIds: [ids.service] });
});

it("refuses a time that runs into another booking's buffer", async () => {
  const first = new Date(nextStart());
  hour++;
  await book(people.staff, first.toISOString());
  const inBuffer = new Date(first.getTime() + 40 * 60_000).toISOString();
  expect(await outcomeOf(book(people.staff, inBuffer, "ola@example.com"))).toBe("slot_taken");
});

it.each([
  { stored: null, booked: "+47 900 00 000", expected: "+47 900 00 000" },
  { stored: "+47 911 11 111", booked: "+47 900 00 000", expected: "+47 911 11 111" },
])(
  "a booking from a known address keeps its customer, with phone $expected",
  async ({ stored, booked, expected }) => {
    const [known] = await db
      .insert(customers)
      .values({ siteId: ids.site, name: "Kari Nordmann", email: "kari@example.com", phone: stored })
      .returning();
    const booking = await createBooking(deps, people.staff, ids.site, {
      serviceId: ids.service,
      employeeId: ids.employee,
      startsAt: nextStart(),
      customer: { name: "K", email: "Kari@Example.com", phone: booked },
    });
    expect(booking.customer).toMatchObject({
      id: known?.id,
      name: "Kari Nordmann",
      phone: expected,
    });
  },
);

const seedBooking = (
  customerId: string,
  startsAt: Date,
  status: (typeof bookings.$inferInsert)["status"],
  times: { createdAt?: Date; updatedAt?: Date } = {},
) => {
  const endsAt = new Date(startsAt.getTime() + 30 * 60_000);
  return db.insert(bookings).values({
    siteId: ids.site,
    customerId,
    serviceName: "Klipp",
    employeeName: "Anna",
    startsAt,
    endsAt,
    busyUntil: endsAt,
    status,
    source: "studio",
    createdBy: "test",
    ...times,
  });
};

it("lists customers by their next booking that still holds, then by their last one", async () => {
  const now = new Date("2030-06-10T12:00:00Z");
  const booked = {
    Anne: [
      ["2030-06-01T08:00:00.000Z", "completed"],
      ["2030-06-11T08:00:00.000Z", "cancelled"],
      ["2030-06-12T08:00:00.000Z", "requested"],
    ],
    "Bo, under way": [["2030-06-10T11:45:00.000Z", "confirmed"]],
    "Cato, only cancelled": [["2030-06-11T08:00:00.000Z", "cancelled"]],
    Dina: [["2030-06-05T08:00:00.000Z", "no_show"]],
    "Eva, never closed": [["2030-06-09T08:00:00.000Z", "confirmed"]],
  } as const;
  for (const [name, list] of Object.entries(booked)) {
    const { id } = await createCustomer(deps, people.staff, ids.site, { name });
    for (const [startsAt, status] of list) await seedBooking(id, new Date(startsAt), status);
  }

  const { items } = await listCustomers(
    { ...deps, clock: { now: () => now } },
    people.staff,
    ids.site,
    { order: "booking" },
  );

  expect(
    items.map((c) => [c.name, c.bookings, c.nextBooking?.startsAt, c.lastBooking?.startsAt]),
  ).toEqual([
    ["Bo, under way", 1, "2030-06-10T11:45:00.000Z", "2030-06-10T11:45:00.000Z"],
    ["Anne", 3, "2030-06-12T08:00:00.000Z", "2030-06-01T08:00:00.000Z"],
    ["Eva, never closed", 1, undefined, "2030-06-09T08:00:00.000Z"],
    ["Dina", 1, undefined, "2030-06-05T08:00:00.000Z"],
    ["Cato, only cancelled", 1, undefined, undefined],
  ]);
});

it("lists and exports the customers who have not booked since a day", async () => {
  const booked = {
    Lapsed: [["2030-03-09T22:59:00.000Z", "completed"]],
    "Cancelled the next one": [
      ["2030-02-01T08:00:00.000Z", "no_show"],
      ["2030-07-01T08:00:00.000Z", "cancelled"],
    ],
    "Booked that day": [["2030-03-09T23:00:00.000Z", "completed"]],
    "Booked ahead": [
      ["2030-02-01T08:00:00.000Z", "completed"],
      ["2030-07-01T08:00:00.000Z", "requested"],
    ],
    "Only declined": [["2030-02-01T08:00:00.000Z", "declined"]],
    "Never booked": [],
  } as const;
  for (const [name, list] of Object.entries(booked)) {
    const { id } = await createCustomer(deps, people.staff, ids.site, { name });
    for (const [startsAt, status] of list) await seedBooking(id, new Date(startsAt), status);
  }
  const filter = { noBookingSince: "2030-03-10" };
  const expected = ["Cancelled the next one", "Lapsed"];

  const { items, total } = await listCustomers(deps, people.staff, ids.site, filter);
  expect(items.map((c) => c.name)).toEqual(expected);
  expect(total).toBe(expected.length);

  const csv = await exportCustomers(deps, people.staff, ids.site, filter);
  const rows = csv.trimEnd().split("\r\n").slice(1);
  expect(rows.map((row) => row.split(",")[0])).toEqual(expected.map((name) => `"${name}"`));
});

it.each([
  { now: "2030-06-10T21:59:00Z", due: ["Overdue"] },
  { now: "2030-06-10T22:00:00Z", due: ["Overdue", "On the 11th"] },
])("lists whom to follow up by the day in Norway at $now", async ({ now, due }) => {
  const add = (name: string, date?: string) =>
    createCustomer(deps, people.staff, ids.site, { name, followUp: date ? { date } : null });
  await add("Later", "2030-06-20");
  await add("On the 11th", "2030-06-11");
  const overdue = await add("Overdue", "2030-06-01");
  const done = await add("Done", "2030-06-01");
  await add("Never");
  await updateCustomer(deps, people.staff, ids.site, overdue.id, { phone: "+47 900 00 000" });
  await updateCustomer(deps, people.staff, ids.site, done.id, { followUp: null });
  const listed = async (followUp: "due" | "any") => {
    const at = { ...deps, clock: { now: () => new Date(now) } };
    const { items } = await listCustomers(at, people.staff, ids.site, { followUp });
    return items.map((c) => c.name);
  };

  expect(await listed("due")).toEqual(due);
  expect(await listed("any")).toEqual(["Overdue", "On the 11th", "Later"]);
});

it("lists the site's tags by how many of its customers hold them, ignoring case", async () => {
  await createCustomer(deps, people.staff, ids.site, {
    name: "Kari",
    tags: ["VIP", "stamkunde", "vip"],
  });
  await db.insert(customers).values([
    { siteId: ids.site, name: "Ola", tags: ["stamkunde"] },
    { siteId: ids.site, name: "Per", tags: ["allergi", "stamkunde", "VIP"] },
    { siteId: ids.other, name: "Elsewhere", tags: ["allergi", "nabo"] },
  ]);

  expect(await listCustomerTags(deps, people.staff, ids.site)).toEqual([
    { tag: "stamkunde", customers: 3 },
    { tag: "VIP", customers: 2 },
    { tag: "allergi", customers: 1 },
  ]);
});

const seedFieldCustomers = async () => {
  await createCustomer(deps, people.staff, ids.site, {
    name: "Kari",
    fields: { " Plan Tier ": " Pluss " },
  });
  await db.insert(customers).values([
    { siteId: ids.site, name: "Ola", fields: { "Plan Tier": "Standard" } },
    { siteId: ids.site, name: "Per", fields: { Referrer: "Pluss", "Plan Tier": "Pluss" } },
    { siteId: ids.site, name: "Siri", fields: { Referrer: "Pluss" } },
    { siteId: ids.other, name: "Elsewhere", fields: { "Plan Tier": "Pluss", Secret: "x" } },
  ]);
};

it.each<{ query: ListCustomersQuery; expected: string[] }>([
  { query: { field: "Plan Tier" }, expected: ["Kari", "Ola", "Per"] },
  { query: { field: "Plan Tier", fieldValue: "Pluss" }, expected: ["Kari", "Per"] },
  { query: { field: "Referrer", fieldValue: "Standard" }, expected: [] },
  { query: { q: "standard" }, expected: ["Ola"] },
])("filters customers by their fields: $query", async ({ query, expected }) => {
  await seedFieldCustomers();
  const { items } = await listCustomers(deps, people.staff, ids.site, query);
  expect(items.map((c) => c.name)).toEqual(expected);
});

it("refuses fields whose keys differ only by case", async () => {
  const create = createCustomer(deps, people.staff, ids.site, {
    name: "Kari",
    fields: { Plan: "Pluss", plan: "Standard" },
  });
  await expect(create).rejects.toThrow(/differs only by case/);
});

it("lists the site's field keys and values by how many customers hold them", async () => {
  await seedFieldCustomers();

  expect(await listCustomerFields(deps, people.staff, ids.site)).toEqual([
    {
      key: "Plan Tier",
      customers: 3,
      values: [
        { value: "Pluss", customers: 2 },
        { value: "Standard", customers: 1 },
      ],
    },
    { key: "Referrer", customers: 2, values: [{ value: "Pluss", customers: 2 }] },
  ]);
});

it("exports a column per field key, escaping keys a spreadsheet would run", async () => {
  await db.insert(customers).values([
    { siteId: ids.site, name: "Kari", fields: { "Plan Tier": "Pluss" } },
    { siteId: ids.site, name: "Ola", fields: { "=cmd": "x", constructor: "y" } },
  ]);

  const [header, kari, ola] = (await exportCustomers(deps, people.staff, ids.site)).split("\r\n");

  expect(header?.split(",").slice(-3)).toEqual([`"'=cmd"`, `"constructor"`, `"Plan Tier"`]);
  expect(kari?.split(",").slice(-3)).toEqual(["", "", `"Pluss"`]);
  expect(ola?.split(",").slice(-3)).toEqual([`"x"`, `"y"`, ""]);
});

it.each([
  { from: "requested", to: "confirmed", expected: "allowed" },
  { from: "requested", to: "declined", expected: "allowed" },
  { from: "confirmed", to: "declined", expected: "conflict" },
  { from: "cancelled", to: "confirmed", expected: "conflict" },
  { from: "completed", to: "confirmed", expected: "allowed" },
] as const)("a $from booking becoming $to: $expected", async ({ from, to, expected }) => {
  const booking = await book(people.staff, nextStart());
  await db.update(bookings).set({ status: from }).where(eq(bookings.id, booking.id));
  expect(
    await outcomeOf(updateBooking(deps, people.staff, ids.site, booking.id, { status: to })),
  ).toBe(expected);
});

it("refuses to confirm a completed booking again once another holds its time", async () => {
  const startsAt = nextStart();
  const first = await book(people.staff, startsAt);
  await updateBooking(deps, people.staff, ids.site, first.id, { status: "completed" });
  await book(people.staff, startsAt, "ola@example.com");
  expect(
    await outcomeOf(updateBooking(deps, people.staff, ids.site, first.id, { status: "confirmed" })),
  ).toBe("slot_taken");
});

it("queues one reminder, and gives it up once the booking has started", async () => {
  await db.delete(bookingSettings);
  const startsAt = new Date(Date.UTC(2031, 0, 1, 9));
  await book(people.staff, startsAt.toISOString());
  await db.delete(outgoingEmails);
  const before = { ...deps, clock: { now: () => new Date(startsAt.getTime() - 2 * 3_600_000) } };

  expect(await queueBookingReminders(before)).toEqual({ queued: 1 });
  expect(await queueBookingReminders(before)).toEqual({ queued: 0 });

  const [reminder] = await db.select().from(outgoingEmails);
  expect(reminder).toMatchObject({ audience: "customer", expiresAt: startsAt });
  expect(reminder?.message?.to).toBe("kari@example.com");
});

it("purges only customers nothing has touched within the retention period", async () => {
  const now = new Date("2030-06-01T00:00:00Z");
  const old = new Date("2027-01-01T00:00:00Z");
  const seed = async (name: string, followUpOn?: string) => {
    const [row] = await db
      .insert(customers)
      .values({ siteId: ids.site, name, followUpOn, updatedAt: old, createdAt: old })
      .returning();
    if (!row) throw new Error("No customer");
    return row.id;
  };
  await seed("Untouched");
  const booked = await seed("Booked lately");
  const noted = await seed("Noted lately");
  const ahead = await seed("To follow up", "2030-06-01");
  await seed("Follow-up passed", "2030-05-31");
  await seedBooking(booked, new Date("2030-05-01T08:00:00Z"), "completed", {
    createdAt: old,
    updatedAt: old,
  });
  await db.insert(customerNotes).values({
    siteId: ids.site,
    customerId: noted,
    body: "Prefers mornings",
    authorId: "test",
    authorName: "Test",
    createdAt: new Date("2030-05-01T08:00:00Z"),
    updatedAt: new Date("2030-05-01T08:00:00Z"),
  });
  await db.update(customers).set({ updatedAt: old });

  await purgeCustomers(db, { retentionDays: 730, now, actor: { kind: "system", name: "test" } });

  const left = (await db.select({ id: customers.id }).from(customers)).map((c) => c.id);
  expect(left.sort()).toEqual([booked, noted, ahead].sort());
});

it("deletes a customer with the site's messages from their address", async () => {
  const email = "kari@example.com";
  const { id } = await createCustomer(deps, people.staff, ids.site, { name: "Kari", email });
  await db.delete(formSubmissions);
  const message = (siteId: string, from: string) => ({
    siteId,
    pagePath: "/",
    sectionId: "contact",
    data: { email: from, message: "Hei" },
  });
  await db
    .insert(formSubmissions)
    .values([
      message(ids.site, "Kari@Example.com"),
      message(ids.site, "ola@example.com"),
      message(ids.other, email),
    ]);
  const bookingsKey = keyPrincipal(ids.workspace, ["bookings"]);
  expect(await outcomeOf(deleteCustomer(deps, bookingsKey, ids.site, id))).toBe("forbidden");
  await deleteCustomer(deps, people.staff, ids.site, id);
  const left = await db.select().from(formSubmissions);
  expect(left.map((m) => [m.siteId, m.data.email]).sort()).toEqual(
    [
      [ids.site, "ola@example.com"],
      [ids.other, email],
    ].sort(),
  );
});

it("clears the visitor's address of a booking after a day without touching the booking", async () => {
  const made = new Date("2026-12-20T10:00:00Z");
  const { id } = await book(people.staff, nextStart());
  await db
    .update(bookings)
    .set({ ipHash: "a".repeat(32), createdAt: made, updatedAt: made })
    .where(eq(bookings.id, id));
  const hashAt = async (now: string) => {
    await forgetVisitorAddresses(db, new Date(now));
    const [row] = await db.select().from(bookings).where(eq(bookings.id, id));
    return row;
  };
  expect((await hashAt("2026-12-21T09:59:00Z"))?.ipHash).toBe("a".repeat(32));
  expect(await hashAt("2026-12-21T10:01:00Z")).toMatchObject({ ipHash: null, updatedAt: made });
});
