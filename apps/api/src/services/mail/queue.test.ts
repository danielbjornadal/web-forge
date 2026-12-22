import {
  type Booking,
  bookings,
  createDb,
  customers,
  eq,
  formSubmissions,
  type OutgoingEmail,
  outgoingEmails,
  sites,
} from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
import type { Principal } from "../../auth/principal";
import {
  createBooking,
  listBookings,
  type UpdateBookingInput,
  updateBooking,
} from "../bookings/bookings";
import { createEmployee, createService } from "../bookings/setup";
import { purgeMail, queueMail } from "./queue";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 5 });
const start = new Date("2030-01-07T08:00:00Z");
let now = start;
const mail = testMail(db, () => now);
const deps = testServices(db, { clock: { now: () => now } });
const later = (minutes: number) => {
  now = new Date(now.getTime() + minutes * 60_000);
};
const message = { to: "post@salong.no", subject: "Hei", text: "Hei", html: "<p>Hei</p>" };
const unreachable = Object.assign(new Error("down"), { code: "ECONNECTION" });
let principal: Principal;
let siteId = "";

beforeAll(async () => {
  await truncateAll(db);
  const workspaceId = await seedWorkspace(db, "mail");
  principal = keyPrincipal(workspaceId, allScopes);
  siteId = (await seedSite(db, workspaceId, "salong")).siteId;
});
beforeEach(async () => {
  await claimSite(db, siteId);
  now = start;
  mail.sent.length = 0;
  mail.failure.error = undefined;
  await db.delete(outgoingEmails);
  await db.delete(formSubmissions);
  await db.delete(customers);
});
afterAll(() => close());

const stored = async () => (await db.select().from(outgoingEmails))[0];

async function queueForSubmission(extra: { expiresAt?: Date } = {}) {
  const [submission] = await db
    .insert(formSubmissions)
    .values({ siteId, pagePath: "/", sectionId: "contact", data: {} })
    .returning();
  if (!submission) throw new Error("No submission");
  const about = { siteId, submissionId: submission.id };
  await queueMail(db, [{ ...about, audience: "business", message, ...extra }], now);
  return async () => {
    const [row] = await db
      .select({ status: formSubmissions.mailStatus, error: formSubmissions.mailError })
      .from(formSubmissions)
      .where(eq(formSubmissions.id, submission.id));
    return row;
  };
}

it("tries a failed e-mail again when it is due, and keeps no content once it is sent", async () => {
  const submission = await queueForSubmission();
  mail.failure.error = unreachable;
  expect(await mail.deliver()).toEqual({ sent: 0, failed: 1 });
  expect(await submission()).toEqual({ status: "pending", error: "ECONNECTION" });

  mail.failure.error = undefined;
  expect(await mail.deliver()).toEqual({ sent: 0, failed: 0 });
  later(1);
  expect(await mail.deliver()).toEqual({ sent: 1, failed: 0 });
  expect(await submission()).toEqual({ status: "sent", error: null });
  expect(await stored()).toMatchObject({ status: "sent", attempts: 2, message: null });
});

it("sends each e-mail once when several processes send at the same time", async () => {
  const mails = Array.from({ length: 12 }, (_, i) => ({
    audience: "business" as const,
    message: { ...message, to: `person-${i}@example.com` },
  }));
  await queueMail(db, mails, now);

  await Promise.all([mail.deliver(), mail.deliver(), mail.deliver()]);

  expect(mail.sent.map((m) => m.to).sort()).toEqual(mails.map((m) => m.message.to).sort());
});

it.each<{
  name: string;
  error?: unknown;
  attempts?: number;
  lateMinutes?: number;
  madePrivate?: boolean;
  code: string;
}>([
  {
    name: "whose address the receiving server refuses",
    error: Object.assign(new Error("no such user"), {
      code: "EENVELOPE",
      command: "RCPT TO",
      responseCode: 550,
    }),
    code: "EENVELOPE 550",
  },
  { name: "that failed on its last try", error: unreachable, attempts: 8, code: "ECONNECTION" },
  { name: "that has lost its point", lateMinutes: 60, code: "expired" },
  { name: "of a site made private meanwhile", madePrivate: true, code: "site_not_live" },
])("gives up an e-mail $name", async ({ error, attempts = 0, lateMinutes = 0, ...row }) => {
  const submission = await queueForSubmission({ expiresAt: new Date(now.getTime() + 30 * 60_000) });
  await db.update(outgoingEmails).set({ attempts });
  mail.failure.error = error;
  later(lateMinutes);
  if (row.madePrivate) await db.update(sites).set({ liveAt: null }).where(eq(sites.id, siteId));

  await mail.deliver();

  expect(mail.sent).toEqual([]);
  expect(await submission()).toEqual({ status: "failed", error: row.code });
  expect(await stored()).toMatchObject({ status: "failed", message: null });
});

describe("changing a booking whose e-mails have not gone out", () => {
  let serviceId = "";
  let employeeId = "";
  beforeAll(async () => {
    const service = await createService(deps, principal, siteId, {
      name: "Klipp",
      durationMinutes: 30,
    });
    serviceId = service.id;
    const employee = await createEmployee(deps, principal, siteId, {
      name: "Anna",
      email: "anna@example.com",
      serviceIds: [serviceId],
    });
    employeeId = employee.id;
  });

  it.each<{
    name: string;
    from: Booking["status"];
    change: UpdateBookingInput;
    customer?: RegExp;
    employee?: RegExp;
    /** Whom the changed booking still says were not told. */
    untold?: string[];
  }>([
    {
      name: "confirming a request still tells the employee of it",
      from: "requested",
      change: { status: "confirmed" },
      customer: /bekreftet/,
      employee: /^Ny bestilling/,
      untold: ["employee"],
    },
    {
      name: "confirming twice keeps both",
      from: "confirmed",
      change: { status: "confirmed" },
      customer: /bekreftet/,
      employee: /^Ny bestilling/,
      untold: ["customer", "employee"],
    },
    {
      name: "cancelling without telling the customer drops the confirmation",
      from: "confirmed",
      change: { status: "cancelled", notify: false },
      employee: /^Avlyst/,
    },
    {
      name: "moving it tells both the new time only",
      from: "confirmed",
      change: { startsAt: "2030-01-08T11:00:00Z" },
      customer: /flyttet/,
      employee: /^Flyttet/,
    },
  ])("$name", async ({ from, change, customer, employee, untold = [] }) => {
    const booking = await createBooking(deps, principal, siteId, {
      serviceId,
      employeeId,
      startsAt: "2030-01-08T09:00:00Z",
      customer: { name: "Kari", email: "kari@example.com" },
    });
    await db.update(bookings).set({ status: from }).where(eq(bookings.id, booking.id));
    mail.failure.error = unreachable;
    await mail.deliver();
    const { items } = await listBookings(deps, principal, siteId, {});
    expect(items[0]?.mailProblems).toEqual([
      { to: "customer", status: "retrying" },
      { to: "employee", status: "retrying" },
    ]);

    mail.failure.error = undefined;
    const changed = await updateBooking(deps, principal, siteId, booking.id, change);
    expect(changed.mailProblems.map((problem) => problem.to)).toEqual(untold);
    later(5);
    await mail.deliver();

    const subjects = (to: string) => mail.sent.filter((m) => m.to === to).map((m) => m.subject);
    expect(subjects("kari@example.com")).toEqual(customer ? [expect.stringMatching(customer)] : []);
    expect(subjects("anna@example.com")).toEqual(employee ? [expect.stringMatching(employee)] : []);
  });
});

it("purges finished e-mails after 30 days and keeps the ones still to send", async () => {
  const row = (status: OutgoingEmail["status"], daysAgo: number) => ({
    audience: "business" as const,
    status,
    message: status === "pending" ? message : null,
    createdAt: new Date(now.getTime() - daysAgo * 86_400_000),
  });
  await db
    .insert(outgoingEmails)
    .values([row("sent", 31), row("failed", 31), row("sent", 29), row("pending", 31)]);

  expect(await purgeMail(db, now)).toEqual({ deleted: 2 });
});
