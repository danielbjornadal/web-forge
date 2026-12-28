import {
  type Booking,
  bookingFeedback,
  bookingSettings,
  bookings,
  createDb,
  customers,
  eq,
  outgoingEmails,
  pages,
  sites,
} from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  claimSite,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testMail,
  testPlans,
  testServices,
} from "../../../test/support";
import type { Principal } from "../../auth/principal";
import { AppError } from "../../errors";
import type { ServiceDeps } from "../deps";
import { liveContent } from "../live";
import { publishSite } from "../publish";
import { askForFeedback, updateBooking } from "./bookings";
import { deleteFeedback, listFeedback, updateFeedback } from "./feedback";
import { queueFeedbackRequests } from "./jobs";
import { bookingLinkToken } from "./links";
import { type GiveFeedbackInput, giveFeedback, manageBooking, stopFeedback } from "./public";
import { updateBookingSettings } from "./setup";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 3 });
const HOUR_MS = 3_600_000;
const now = new Date("2030-01-10T12:00:00Z");
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * HOUR_MS);
const mail = testMail(db, () => now);
let deps: ServiceDeps;
let owner: Principal;
const ids = { site: "", snapshot: "", other: "" };

beforeAll(async () => {
  await truncateAll(db);
  deps = testServices(db, { clock: { now: () => now }, plans: testPlans });
  const workspace = await seedWorkspace(db, "feedback");
  owner = keyPrincipal(workspace, allScopes);
  const { siteId, homeId } = await seedSite(db, workspace, "salong");
  await db
    .update(pages)
    .set({
      doc: {
        sections: [
          { id: "booking", type: "booking", props: {} },
          { id: "reviews", type: "reviews", props: { count: 2 } },
        ],
      },
    })
    .where(eq(pages.id, homeId));
  await claimSite(db, siteId);
  ids.site = siteId;
  ids.snapshot = (await publishSite(deps, owner, siteId)).id;
  ids.other = (await seedSite(db, workspace, "other")).siteId;
  await claimSite(db, ids.other);
});
beforeEach(async () => {
  await db.delete(customers);
  await db.delete(bookingSettings);
  await db.insert(bookingSettings).values({ siteId: ids.site, feedbackSince: hoursAgo(1000) });
  await db
    .update(sites)
    .set({ publishedSnapshotId: ids.snapshot, liveAt: hoursAgo(2000), plan: null })
    .where(eq(sites.id, ids.site));
  mail.sent.length = 0;
});
afterAll(() => close());

/** A booking of an hour that ended 25 hours ago, an hour after its feedback request was due. */
async function seedBooking(values: Partial<Booking> = {}, optOut = false): Promise<Booking> {
  const siteId = values.siteId ?? ids.site;
  const [customer] = await db
    .insert(customers)
    .values({
      siteId,
      name: "Kari Nordmann",
      email: `${crypto.randomUUID()}@example.com`,
      feedbackOptOut: optOut,
    })
    .returning();
  const endsAt = values.endsAt ?? hoursAgo(25);
  const [booking] = await db
    .insert(bookings)
    .values({
      siteId,
      customerId: customer?.id ?? "",
      serviceName: "Klipp",
      employeeName: "Anna",
      startsAt: new Date(endsAt.getTime() - HOUR_MS),
      busyUntil: endsAt,
      status: "confirmed",
      source: "website",
      createdBy: "system:website",
      ...values,
      endsAt,
    })
    .returning();
  if (!booking) throw new Error("No booking");
  return booking;
}

const settings = (values: Partial<typeof bookingSettings.$inferInsert>) =>
  db.update(bookingSettings).set(values).where(eq(bookingSettings.siteId, ids.site));

const setPlan = (plan: string) => db.update(sites).set({ plan }).where(eq(sites.id, ids.site));

const reasonOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "done",
    (error: unknown) =>
      error instanceof AppError
        ? ((error.details as { reason?: string } | undefined)?.reason ?? error.code)
        : error,
  );

it.each<{
  name: string;
  booking?: Partial<Booking>;
  optOut?: boolean;
  arrange?: () => Promise<unknown>;
  queued: number;
}>([
  { name: "a confirmed booking", queued: 1 },
  { name: "a completed booking", booking: { status: "completed" }, queued: 1 },
  { name: "a no-show", booking: { status: "no_show" }, queued: 0 },
  { name: "a cancelled booking", booking: { status: "cancelled" }, queued: 0 },
  { name: "a booking that ended too lately", booking: { endsAt: hoursAgo(23) }, queued: 0 },
  { name: "a booking over a week late", booking: { endsAt: hoursAgo(24 * 8 + 1) }, queued: 0 },
  { name: "a booking not to ask about", booking: { askFeedback: false }, queued: 0 },
  { name: "a customer who opted out", optOut: true, queued: 0 },
  {
    name: "a booking on a site that does not ask",
    arrange: () => settings({ feedbackSince: null }),
    queued: 0,
  },
  {
    name: "a booking that ended before the site began to ask",
    arrange: () => settings({ feedbackSince: hoursAgo(24) }),
    queued: 0,
  },
  {
    name: "a booking on a site without a page the link leads to",
    arrange: () =>
      db.update(sites).set({ publishedSnapshotId: null }).where(eq(sites.id, ids.site)),
    queued: 0,
  },
  {
    name: "a booking on a site whose plan has no feedback",
    arrange: () => setPlan("small"),
    queued: 0,
  },
])("asks for feedback on $name: $queued", async ({ booking, optOut, arrange, queued }) => {
  await arrange?.();
  await seedBooking(booking, optOut);
  expect(await queueFeedbackRequests(deps)).toEqual({ queued });
  expect(await queueFeedbackRequests(deps)).toEqual({ queued: 0 });
});

it("leads to a page that still has a booking section, until a week after the request was due", async () => {
  const booking = await seedBooking({ pagePath: "/removed" });
  await queueFeedbackRequests(deps);
  const [request] = await db.select().from(outgoingEmails);
  expect(request?.expiresAt).toEqual(new Date(booking.endsAt.getTime() + 8 * 24 * HOUR_MS));
  expect(request?.message?.text).toContain(`http://salong.sites.test/#booking=${booking.id}.`);
});

it("asks once, whatever happens to the booking while the request waits and after it has gone out", async () => {
  const booking = await seedBooking();
  const change = (status: "completed" | "confirmed" | "no_show") =>
    updateBooking(deps, owner, ids.site, booking.id, { status });
  await queueFeedbackRequests(deps);
  // Completing it keeps the waiting request; a no-show takes it back until staff correct it.
  expect((await change("completed")).feedbackSentAt).not.toBeNull();
  await change("confirmed");
  expect((await change("no_show")).feedbackSentAt).toBeNull();
  await change("confirmed");
  expect(await queueFeedbackRequests(deps)).toEqual({ queued: 1 });

  await mail.deliver();
  // The confirmation it queues is still waiting when the booking is completed again.
  await change("completed");
  await change("confirmed");
  await change("completed");
  expect(await queueFeedbackRequests(deps)).toEqual({ queued: 0 });
});

it("keeps asking about the same bookings when the settings are saved again", async () => {
  await updateBookingSettings(deps, owner, ids.site, {
    feedbackEnabled: true,
    feedbackDelayHours: 1,
  });
  await seedBooking();
  expect(await queueFeedbackRequests(deps)).toEqual({ queued: 1 });
});

const linkOf = (booking: Booking, siteId = booking.siteId) => ({
  siteId,
  token: bookingLinkToken(deps.bookings.linkSecret, booking.id),
});
const asked = { feedbackSentAt: hoursAgo(1) };
const answer = { rating: 4, comment: "Fint!", displayName: "Kari N.", publish: true };

it.each<{
  name: string;
  given?: Partial<GiveFeedbackInput>;
  autoPublish?: boolean;
  status: string;
}>([
  { name: "a comment waits for staff", status: "pending" },
  { name: "a comment is published at once", autoPublish: true, status: "published" },
  {
    name: "a comment the customer keeps off the website",
    given: { publish: false },
    autoPublish: true,
    status: "private",
  },
  { name: "a rating alone", given: { comment: " " }, autoPublish: true, status: "private" },
])("stores $name as $status", async ({ given, autoPublish = false, status }) => {
  await settings({ feedbackAutoPublish: autoPublish });
  const booking = await seedBooking(asked);
  expect((await manageBooking(deps, linkOf(booking))).feedback).toBe("open");
  const after = await giveFeedback(deps, { ...linkOf(booking), ...answer, ...given });
  expect(after.feedback).toBe("given");
  const { items } = await listFeedback(deps, owner, ids.site, {});
  expect(items).toMatchObject([{ status, rating: 4, booking: { id: booking.id } }]);
});

it.each<{
  name: string;
  booking?: Partial<Booking>;
  arrange?: (booking: Booking) => Promise<unknown>;
  link?: (booking: Booking) => { siteId: string; token: string };
  reason: string;
}>([
  { name: "before it ends", booking: { endsAt: hoursAgo(-1) }, reason: "feedback_closed" },
  { name: "that was cancelled", booking: { status: "cancelled" }, reason: "feedback_closed" },
  { name: "nobody asked about", booking: { feedbackSentAt: null }, reason: "feedback_closed" },
  {
    name: "once the site stopped asking",
    arrange: () => settings({ feedbackSince: null }),
    reason: "feedback_closed",
  },
  {
    name: "a second time",
    arrange: (booking) => giveFeedback(deps, { ...linkOf(booking), ...answer }),
    reason: "feedback_given",
  },
  {
    name: "after staff deleted the first answer",
    arrange: async (booking) => {
      await giveFeedback(deps, { ...linkOf(booking), ...answer });
      const { items } = await listFeedback(deps, owner, ids.site, {});
      await deleteFeedback(deps, owner, ids.site, items[0]?.id ?? "");
    },
    reason: "feedback_closed",
  },
  {
    name: "through another site",
    link: (booking) => linkOf(booking, ids.other),
    reason: "not_found",
  },
])("refuses feedback on a booking $name: $reason", async (row) => {
  const booking = await seedBooking({ ...asked, ...row.booking });
  await row.arrange?.(booking);
  const link = row.link?.(booking) ?? linkOf(booking);
  expect(await reasonOf(giveFeedback(deps, { ...link, ...answer }))).toBe(row.reason);
});

it.each<{
  name: string;
  booking?: Partial<Booking>;
  optOut?: boolean;
  arrange?: () => Promise<unknown>;
  outcome: string;
}>([
  {
    name: "that ended before the site began to ask",
    arrange: () => settings({ feedbackSince: hoursAgo(1) }),
    outcome: "done",
  },
  { name: "not to ask about by itself", booking: { askFeedback: false }, outcome: "done" },
  { name: "already asked about", booking: asked, outcome: "feedback_asked" },
  { name: "that is not over", booking: { endsAt: hoursAgo(-1) }, outcome: "feedback_closed" },
  { name: "nobody came to", booking: { status: "no_show" }, outcome: "feedback_closed" },
  { name: "of a customer who opted out", optOut: true, outcome: "feedback_closed" },
  {
    name: "of a site that does not ask",
    arrange: () => settings({ feedbackSince: null }),
    outcome: "feedback_closed",
  },
  {
    name: "of a site without a page to answer on",
    arrange: () =>
      db.update(sites).set({ publishedSnapshotId: null }).where(eq(sites.id, ids.site)),
    outcome: "feedback_closed",
  },
  {
    name: "of a private site",
    arrange: () => db.update(sites).set({ liveAt: null }).where(eq(sites.id, ids.site)),
    outcome: "feedback_closed",
  },
  { name: "of another site", booking: { siteId: "other" }, outcome: "not_found" },
])("asks now about a booking $name: $outcome", async ({ booking, optOut, arrange, outcome }) => {
  await arrange?.();
  const { id } = await seedBooking(
    { ...booking, ...(booking?.siteId && { siteId: ids.other }) },
    optOut,
  );
  expect(await reasonOf(askForFeedback(deps, owner, ids.site, id))).toBe(outcome);
  expect(await db.select().from(outgoingEmails)).toHaveLength(outcome === "done" ? 1 : 0);
});

it("takes the answer to a request staff sent, and asks nothing more by itself", async () => {
  const booking = await seedBooking({ askFeedback: false });
  await askForFeedback(deps, owner, ids.site, booking.id);
  expect(await queueFeedbackRequests(deps)).toEqual({ queued: 0 });
  await mail.deliver();
  expect(mail.sent).toHaveLength(1);
  expect((await giveFeedback(deps, { ...linkOf(booking), ...answer })).feedback).toBe("given");
});

it("asks again when the request could not be delivered, by staff or once the booking changes", async () => {
  const booking = await seedBooking();
  mail.failure.error = { command: "RCPT TO", responseCode: 550 };
  try {
    await askForFeedback(deps, owner, ids.site, booking.id);
    await mail.deliver();
    await askForFeedback(deps, owner, ids.site, booking.id);
    await mail.deliver();
  } finally {
    delete mail.failure.error;
  }
  await updateBooking(deps, owner, ids.site, booking.id, { status: "completed" });
  expect(await queueFeedbackRequests(deps)).toEqual({ queued: 1 });
  await mail.deliver();
  expect(mail.sent).toHaveLength(1);
  expect(await reasonOf(askForFeedback(deps, owner, ids.site, booking.id))).toBe("feedback_asked");
});

it("stops asking the customer about later bookings", async () => {
  const booking = await seedBooking(asked);
  await stopFeedback(deps, linkOf(booking));
  await seedBooking({ customerId: booking.customerId });
  expect(await queueFeedbackRequests(deps)).toEqual({ queued: 0 });
});

async function seedFeedback(values: Partial<typeof bookingFeedback.$inferInsert> = {}) {
  const booking = await seedBooking({ siteId: values.siteId ?? ids.site });
  const [row] = await db
    .insert(bookingFeedback)
    .values({
      siteId: booking.siteId,
      bookingId: booking.id,
      rating: 5,
      comment: "Topp",
      status: "published",
      ...values,
    })
    .returning();
  if (!row) throw new Error("No feedback");
  return row;
}

it.each([
  {
    name: "private feedback",
    values: () => ({ status: "private" as const }),
    reason: "feedback_private",
  },
  { name: "another site's feedback", values: () => ({ siteId: ids.other }), reason: "not_found" },
])("refuses to publish $name", async ({ values, reason }) => {
  const { id } = await seedFeedback(values());
  const publish = updateFeedback(deps, owner, ids.site, id, { status: "published" });
  expect(await reasonOf(publish)).toBe(reason);
});

it("shows visitors the newest published comments of the site, without who wrote them", async () => {
  await seedFeedback({ comment: "Eldst", createdAt: hoursAgo(9) });
  await seedFeedback({ comment: "Eldre", createdAt: hoursAgo(8), displayName: "K." });
  // Midnight has passed in Norway, so this one is from February.
  await seedFeedback({ comment: "Nyest", createdAt: new Date("2030-01-31T23:30:00Z") });
  for (const status of ["pending", "hidden", "private"] as const) await seedFeedback({ status });
  await seedFeedback({ siteId: ids.other });

  const live = await liveContent(deps, ids.site, ids.snapshot);
  expect(live).toEqual({
    data: {},
    rendered: {},
    reviews: {
      moderated: true,
      items: [
        { rating: 5, comment: "Nyest", month: "2030-02" },
        { rating: 5, comment: "Eldre", author: "K.", month: "2030-01" },
      ],
    },
    maxAgeSeconds: 60,
  });
});

it("shows no comments on a site whose plan has no feedback", async () => {
  await seedFeedback();
  await setPlan("small");
  expect(await liveContent(deps, ids.site, ids.snapshot)).not.toHaveProperty("reviews");
});
