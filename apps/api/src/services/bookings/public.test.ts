import { bookingSettings, bookings, createDb, customers, eq, pages, sites } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import type { OpeningHours } from "@forge/schema";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testMailer,
  testServices,
} from "../../../test/support";
import { AppError } from "../../errors";
import { publishSite } from "../publish";
import { bookingLinkToken } from "./links";
import {
  cancelBookingByLink,
  createPublicBooking,
  manageBooking,
  type PublicBookingDeps,
  publicBookingInfo,
} from "./public";
import { createEmployee, createService } from "./setup";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 3 });
const mail = testMailer();
/** Monday 07.01.2030 07:00 in Norway. */
let now = new Date("2030-01-07T06:00:00Z");
let deps: PublicBookingDeps;
const ref = { siteId: "", snapshotId: "", sectionId: "booking" };
const ids = { quick: "", manual: "", employee: "", workspace: "" };

const weekdays: OpeningHours = {
  weekly: Object.fromEntries(
    ["monday", "tuesday", "wednesday", "thursday", "friday"].map((d) => [
      d,
      [{ opens: "09:00", closes: "17:00" }],
    ]),
  ) as OpeningHours["weekly"],
};

const outcomeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "booked",
    (error: unknown) => (error instanceof AppError ? error.code : error),
  );

let visitor = 0;
const book = (fields: Record<string, string>, ip = `203.0.113.${++visitor}`) =>
  createPublicBooking(deps, {
    ...ref,
    pagePath: "/",
    ip,
    fields: {
      serviceId: ids.quick,
      startsAt: "2030-01-07T09:00:00.000Z",
      name: "Kari Nordmann",
      email: "kari@example.com",
      phone: "+47 900 00 000",
      ...fields,
    },
  });

beforeAll(async () => {
  await truncateAll(db);
  deps = {
    ...testServices(db, { mailer: mail.mailer, clock: { now: () => now } }),
    ipSalt: "test-ip-salt-0123456789abcdef0123456789",
    captcha: null,
  };
  ids.workspace = await seedWorkspace(db, "public-bookings");
  const { siteId, homeId } = await seedSite(db, ids.workspace, "salong");
  await db
    .update(pages)
    .set({ doc: { sections: [{ id: "booking", type: "booking", props: {} }] } })
    .where(eq(pages.id, homeId));
  await db.update(sites).set({ status: "claimed", claimedAt: now }).where(eq(sites.id, siteId));
  const owner = keyPrincipal(ids.workspace, allScopes);
  const snapshot = await publishSite(testServices(db), owner, siteId);
  Object.assign(ref, { siteId, snapshotId: snapshot.id });
  await db.insert(bookingSettings).values({ siteId, enabled: true, hours: weekdays });
  ids.quick = (await createService(deps, owner, siteId, { name: "Klipp", durationMinutes: 30 })).id;
  ids.manual = (
    await createService(deps, owner, siteId, {
      name: "Farge",
      durationMinutes: 60,
      confirmation: "manual",
    })
  ).id;
  ids.employee = (
    await createEmployee(deps, owner, siteId, {
      name: "Anna",
      email: "anna@example.com",
      serviceIds: [ids.quick, ids.manual],
    })
  ).id;
});
beforeEach(async () => {
  now = new Date("2030-01-07T06:00:00Z");
  await db.delete(customers);
  await db
    .update(bookingSettings)
    .set({ enabled: true })
    .where(eq(bookingSettings.siteId, ref.siteId));
  mail.sent.length = 0;
});
afterAll(() => close());

it.each<{
  name: string;
  fields?: Record<string, string>;
  arrange?: () => Promise<void>;
  expected: string;
}>([
  { name: "a free time", expected: "booked" },
  {
    name: "a time sooner than the minimum notice",
    fields: { startsAt: "2030-01-07T06:30:00.000Z" },
    expected: "slot_taken",
  },
  {
    name: "a time outside the booking hours",
    fields: { startsAt: "2030-01-07T18:00:00.000Z" },
    expected: "slot_taken",
  },
  {
    name: "a booking without an e-mail address",
    fields: { email: "" },
    expected: "invalid_submission",
  },
  {
    name: "a name with a NUL character",
    fields: { name: "Kari\u0000Nordmann" },
    expected: "invalid_submission",
  },
  {
    name: "a booking while booking is switched off",
    arrange: async () => {
      await db
        .update(bookingSettings)
        .set({ enabled: false })
        .where(eq(bookingSettings.siteId, ref.siteId));
    },
    expected: "booking_not_found",
  },
  {
    name: "a visitor's sixth booking in 10 minutes",
    arrange: async () => {
      for (let hour = 10; hour < 15; hour++)
        await book(
          { startsAt: `2030-01-08T${hour}:00:00.000Z`, email: `v${hour}@example.com` },
          "198.51.100.7",
        );
    },
    fields: { startsAt: "2030-01-08T15:00:00.000Z" },
    expected: "rate_limited",
  },
])("booking $name: $expected", async ({ fields = {}, arrange, expected }) => {
  await arrange?.();
  const ip = expected === "rate_limited" ? "198.51.100.7" : undefined;
  expect(await outcomeOf(book(fields, ip))).toBe(expected);
});

it("books a visitor, waits for approval where the service asks, and e-mails everyone", async () => {
  const quick = await book({});
  const manual = await book({ serviceId: ids.manual, startsAt: "2030-01-07T11:00:00.000Z" });

  expect([quick.status, manual.status]).toEqual(["confirmed", "requested"]);
  const customerMail = mail.sent.find((m) => m.to === "kari@example.com");
  expect(customerMail?.text).toMatch(
    /http:\/\/salong\.sites\.test\/#booking=[0-9a-f-]{36}\.[\w-]{43}/,
  );
  expect(mail.sent.map((m) => m.to)).toEqual(
    expect.arrayContaining(["kari@example.com", "anna@example.com"]),
  );
});

it("lets a link cancel only its own site's booking, and only until the cancellation notice", async () => {
  await book({});
  const [row] = await db.select().from(bookings).where(eq(bookings.siteId, ref.siteId));
  if (!row) throw new Error("No booking");
  const token = bookingLinkToken(deps.bookings.linkSecret, row.id);
  const tampered = `${row.id}.${"A".repeat(43)}`;

  expect(await outcomeOf(manageBooking(deps, { siteId: ref.siteId, token: tampered }))).toBe(
    "not_found",
  );
  const other = (await seedSite(db, ids.workspace, "other")).siteId;
  expect(await outcomeOf(cancelBookingByLink(deps, { siteId: other, token }))).toBe("not_found");
  now = new Date("2030-01-07T08:30:00Z");
  expect(await outcomeOf(cancelBookingByLink(deps, { siteId: ref.siteId, token }))).toBe(
    "conflict",
  );
  now = new Date("2030-01-06T08:00:00Z");
  expect((await cancelBookingByLink(deps, { siteId: ref.siteId, token })).status).toBe("cancelled");
});

it("offers only services some active employee does", async () => {
  const info = await publicBookingInfo(deps, ref);
  expect(info.open && info.services.map((s) => s.name)).toEqual(["Klipp", "Farge"]);
});
