import {
  bookingSettings,
  bookings,
  createDb,
  customers,
  eq,
  pages,
  sites,
  siteTranslations,
} from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import type { OpeningHours } from "@forge/schema";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  claimSite,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testMail,
  testServices,
} from "../../../test/support";
import { AppError } from "../../errors";
import { publishSite } from "../publish";
import { listBookings, updateBooking } from "./bookings";
import { bookingLinkToken } from "./links";
import {
  cancelBookingByLink,
  createPublicBooking,
  draftBookingInfo,
  draftSlots,
  manageBooking,
  type PublicBookingDeps,
  publicBookingInfo,
} from "./public";
import { createEmployee, createService } from "./setup";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 3 });
/** Monday 07.01.2030 07:00 in Norway. */
let now = new Date("2030-01-07T06:00:00Z");
const mail = testMail(db, () => now);
let deps: PublicBookingDeps;
const consent = "Dere kan lagre det jeg skriver";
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
const book = (
  fields: Record<string, string>,
  {
    sectionId = ref.sectionId,
    ip = `203.0.113.${++visitor}`,
    locale,
  }: { sectionId?: string; ip?: string | undefined; locale?: "en-GB" } = {},
) =>
  createPublicBooking(deps, {
    ...ref,
    sectionId,
    pagePath: "/",
    ip,
    ...(locale && { locale }),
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
    ...testServices(db, { clock: { now: () => now } }),
    ipSalt: "test-ip-salt-0123456789abcdef0123456789",
    captcha: null,
  };
  ids.workspace = await seedWorkspace(db, "public-bookings");
  const { siteId, homeId } = await seedSite(db, ids.workspace, "salong");
  await db
    .update(pages)
    .set({
      doc: {
        sections: [
          { id: "booking", type: "booking", props: { commentInput: "hidden" } },
          {
            id: "visit",
            type: "booking",
            props: {
              addressInput: "required",
              commentInput: "required",
              consentText: consent,
            },
          },
        ],
      },
    })
    .where(eq(pages.id, homeId));
  const [seeded] = await db.select().from(sites).where(eq(sites.id, siteId));
  if (!seeded) throw new Error("No site");
  await db
    .update(sites)
    .set({ settings: { ...seeded.settings, languages: [{ locale: "en-GB", live: true }] } })
    .where(eq(sites.id, siteId));
  await db.insert(siteTranslations).values({
    siteId,
    locale: "en-GB",
    texts: [{ source: consent, value: "You may store what I write", slots: [] }],
    paths: {},
  });
  await claimSite(db, siteId);
  const owner = keyPrincipal(ids.workspace, allScopes);
  const snapshot = await publishSite(testServices(db), owner, siteId);
  Object.assign(ref, { siteId, snapshotId: snapshot.id });
  await db.insert(bookingSettings).values({
    siteId,
    enabled: true,
    hours: weekdays,
    notifyEmail: "office@example.com",
  });
  ids.quick = (await createService(deps, owner, siteId, { name: "Klipp", durationMinutes: 30 })).id;
  ids.manual = (
    await createService(deps, owner, siteId, {
      name: "Hjemmebesøk",
      durationMinutes: 120,
      arrivalWindowCapacity: 2,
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
    .set({ enabled: true, hours: weekdays })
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
          { ip: "198.51.100.7" },
        );
    },
    fields: { startsAt: "2030-01-08T15:00:00.000Z" },
    expected: "rate_limited",
  },
  {
    name: "a visitor's 21st booking in a day",
    arrange: async () => {
      for (let i = 0; i < 20; i++) {
        const startsAt = `2030-01-${String(8 + Math.floor(i / 8)).padStart(2, "0")}T${String(8 + (i % 8)).padStart(2, "0")}:00:00.000Z`;
        await book({ startsAt, email: `day${i}@example.com` }, { ip: "198.51.100.7" });
        await db.update(bookings).set({ createdAt: new Date(Date.now() - 2 * 3_600_000) });
      }
    },
    fields: { startsAt: "2030-01-10T14:00:00.000Z" },
    expected: "rate_limited",
  },
  {
    name: "an address with ten bookings ahead",
    arrange: async () => {
      for (let i = 0; i < 10; i++)
        await book({
          startsAt: `2030-01-${i < 5 ? "08" : "09"}T${String(8 + (i % 5)).padStart(2, "0")}:00:00.000Z`,
        });
    },
    fields: { startsAt: "2030-01-10T10:00:00.000Z", email: "Kari@example.com" },
    expected: "rate_limited",
  },
])("booking $name: $expected", async ({ fields = {}, arrange, expected }) => {
  await arrange?.();
  const ip = expected === "rate_limited" ? "198.51.100.7" : undefined;
  expect(await outcomeOf(book(fields, { ip }))).toBe(expected);
});

const visit = { address: "Testveien 14", comment: "Ring på bakdøren", consent: "yes" };

it.each<{ locale?: "en-GB"; accepted: string }>([
  { accepted: consent },
  { locale: "en-GB", accepted: "You may store what I write" },
])("keeps the consent in the language it was shown in: $accepted", async ({ locale, accepted }) => {
  await book(
    { ...visit, serviceId: ids.manual, windowMinutes: "120" },
    { sectionId: "visit", ...(locale && { locale }) },
  );
  const [row] = await db.select({ consent: bookings.consent }).from(bookings);
  expect(row?.consent).toBe(accepted);
});

it("keeps what a visitor gave on the booking and leaves the customer as recorded", async () => {
  await db
    .insert(customers)
    .values({ siteId: ref.siteId, name: "Kari N.", email: "kari@example.com" });
  await book({ ...visit, serviceId: ids.manual, windowMinutes: "120" }, { sectionId: "visit" });
  const [row] = await db
    .select({ booking: bookings, customer: customers })
    .from(bookings)
    .innerJoin(customers, eq(customers.id, bookings.customerId));
  expect(row?.customer).toMatchObject({ name: "Kari N.", phone: null });
  expect(row?.booking).toMatchObject({
    givenName: "Kari Nordmann",
    givenPhone: "+47 900 00 000",
  });
});

it("requires reselection if the chosen window length changed", async () => {
  const request = book(
    { ...visit, serviceId: ids.manual, windowMinutes: "60" },
    { sectionId: "visit" },
  );
  expect(await outcomeOf(request)).toBe("slot_taken");
});

it("replies to a retried visit without holding two places or sending duplicate emails", async () => {
  const fields = {
    ...visit,
    serviceId: ids.manual,
    windowMinutes: "120",
    submissionId: crypto.randomUUID(),
  };
  const submit = () => book(fields, { sectionId: "visit" });
  const result = await submit();
  await mail.deliver();
  expect(await submit()).toEqual(result);
  expect(await mail.deliver()).toEqual({ sent: 0, failed: 0 });
  const other = { ...fields, submissionId: crypto.randomUUID(), email: "other@example.com" };
  expect((await book(other, { sectionId: "visit" })).status).toBe("requested");
});

it("holds places for pending visits and releases them on decline, move and cancellation", async () => {
  const staff = keyPrincipal(ids.workspace, ["bookings"]);
  const request = (email: string, startsAt = "2030-01-07T09:00:00.000Z") =>
    book(
      { ...visit, serviceId: ids.manual, windowMinutes: "120", email, startsAt },
      { sectionId: "visit" },
    );
  await request("one@example.com");
  await request("two@example.com");
  await request("three@example.com", "2030-01-07T11:00:00.000Z");
  const { items } = await listBookings(deps, staff, ref.siteId, {});
  const [first, second, later] = items;
  if (!first || !second || !later) throw new Error("Missing requests");
  const move = () => updateBooking(deps, staff, ref.siteId, later.id, { startsAt: first.startsAt });
  expect(await outcomeOf(request("extra@example.com"))).toBe("slot_taken");
  await updateBooking(deps, staff, ref.siteId, first.id, { status: "confirmed" });
  expect(await outcomeOf(move())).toBe("slot_taken");
  await updateBooking(deps, staff, ref.siteId, second.id, { status: "declined" });
  await move();
  await updateBooking(deps, staff, ref.siteId, first.id, { status: "cancelled" });
  expect((await request("extra@example.com")).status).toBe("requested");
});

it.each([
  { field: "address", value: " ", reason: "required" },
  { field: "address", value: "x".repeat(301), reason: "too_long" },
  { field: "comment", value: "", reason: "required" },
])("refuses a visit with $field: $reason", async ({ field, value, reason }) => {
  await expect(book({ ...visit, [field]: value }, { sectionId: "visit" })).rejects.toMatchObject({
    code: "invalid_submission",
    details: { issues: [{ field, reason }] },
  });
});

it("ignores hidden visit details and confirms an appointment with a single start time", async () => {
  const quick = await book(visit);
  expect(quick).toMatchObject({ status: "confirmed", arrivalWindow: false });
  const [row] = await db.select().from(bookings).where(eq(bookings.siteId, ref.siteId));
  expect(row).toMatchObject({ address: null, comment: null });
  await mail.deliver();
  const customerMail = mail.sent.find((m) => m.to === "kari@example.com");
  expect(customerMail?.text).toContain("10:00");
  expect(customerMail?.text).not.toContain("10:30");
  expect(customerMail?.text).toMatch(
    /http:\/\/salong\.sites\.test\/#booking=[0-9a-f-]{36}\.[\w-]{43}/,
  );
});

it("keeps visit details private and sends the requested arrival window for approval", async () => {
  const result = await book(
    { ...visit, serviceId: ids.manual, windowMinutes: "120", startsAt: "2030-01-07T08:00:00.000Z" },
    { sectionId: "visit" },
  );
  expect(result).toMatchObject({
    status: "requested",
    arrivalWindow: true,
    endsAt: "2030-01-07T10:00:00.000Z",
  });
  const [row] = await db.select().from(bookings).where(eq(bookings.siteId, ref.siteId));
  if (!row) throw new Error("No booking");
  const { address, comment } = visit;
  expect(row).toMatchObject({ address, comment });
  const token = bookingLinkToken(deps.bookings.linkSecret, row.id);
  const managed = await manageBooking(deps, { siteId: ref.siteId, token });
  expect(managed).toMatchObject(result);
  await mail.deliver();
  expect(mail.sent.map((m) => m.to)).toEqual(
    expect.arrayContaining(["kari@example.com", "anna@example.com", "office@example.com"]),
  );
  for (const message of mail.sent) {
    expect(message.text).toContain("09:00–11:00");
    expect(message.html).toContain("09:00–11:00");
  }
  const exposed = JSON.stringify([result, managed, mail.sent]);
  for (const value of [address, comment]) expect(exposed).not.toContain(value);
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
  expect(info.open && info.services).toMatchObject([
    { id: ids.quick, arrivalWindow: false, confirmation: "automatic" },
    { id: ids.manual, arrivalWindow: true, confirmation: "manual" },
  ]);
});

it("shows a draft what visitors will be offered while booking is switched off", async () => {
  await db
    .update(bookingSettings)
    .set({ enabled: false, hours: null })
    .where(eq(bookingSettings.siteId, ref.siteId));
  const day = "2030-01-13";
  const [site] = await db.select().from(sites).where(eq(sites.id, ref.siteId));
  const settings = site?.settings;
  if (!settings) throw new Error("The test site is missing");
  const openingHours: OpeningHours = {
    weekly: {},
    exceptions: [{ date: day, intervals: [{ opens: "09:00", closes: "11:00" }] }],
  };
  await db
    .update(sites)
    .set({ settings: { ...settings, business: { ...settings.business, openingHours } } })
    .where(eq(sites.id, ref.siteId));
  expect(await publicBookingInfo(deps, ref)).toEqual({ open: false });
  expect((await draftBookingInfo(deps, ref)).open).toBe(true);
  const { days } = await draftSlots(deps, {
    siteId: ref.siteId,
    serviceId: ids.quick,
    from: day,
    to: day,
  });
  expect(days[0]?.slots.length).toBeGreaterThan(0);
});
