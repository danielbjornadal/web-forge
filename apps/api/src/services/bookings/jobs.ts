import {
  and,
  asc,
  type Booking,
  bookingFeedback,
  bookingSettings,
  bookings,
  customerNotes,
  customers,
  eq,
  isNotNull,
  lt,
  notInArray,
  type SQL,
  sites,
  snapshots,
  sql,
} from "@forge/db";
import { osloDateOf } from "@forge/schema";
import type { Actor } from "../../auth/principal";
import { recordAudit } from "../audit";
import type { DbOrTx } from "../db";
import type { ServiceDeps } from "../deps";
import { sitesWithout } from "../entitlements";
import { type BookingMailKinds, queueBookingMails } from "./bookings";
import {
  defaultBookingSettings,
  FEEDBACK_LATE_DAYS,
  MAX_FEEDBACK_DELAY_HOURS,
  readBookingSettings,
  snapshotHasBooking,
} from "./common";
import type { LinkSettings } from "./links";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MAIL_INTERVAL_MS = 5 * 60_000;
/** Reminders, and feedback requests, queued per run at most; the rest are on the next runs. */
const BATCH = 500;
/** Key of the advisory lock that lets one purge of customers run at a time across processes. */
const PURGE_LOCK_KEY = 7_241_806_002;

type JobDeps = Pick<ServiceDeps, "db" | "clock" | "mail"> & { bookings: LinkSettings };

/**
 * Queues an e-mail to the customer of every booking that `isDue`, those with the earliest
 * `order` first. A booking is marked in the statement that claims it, in the transaction that
 * queues its e-mail, so two processes never queue the same e-mail and a booking changed
 * meanwhile is skipped.
 */
async function queueDue(
  deps: JobDeps,
  isDue: SQL,
  order: typeof bookings.startsAt | typeof bookings.endsAt,
  mark: Partial<Booking>,
  kindsFor: (tx: DbOrTx, booking: Booking) => BookingMailKinds | Promise<BookingMailKinds>,
): Promise<{ queued: number }> {
  const due = await deps.db
    .select({ id: bookings.id })
    .from(bookings)
    .where(isDue)
    .orderBy(asc(order))
    .limit(BATCH);
  let queued = 0;
  for (const { id } of due)
    await deps.db.transaction(async (tx) => {
      const [booking] = await tx
        .update(bookings)
        .set(mark)
        .where(and(eq(bookings.id, id), isDue))
        .returning();
      if (!booking) return;
      const [row] = await tx
        .select({ customer: customers, site: sites })
        .from(customers)
        .innerJoin(sites, eq(sites.id, customers.siteId))
        .where(eq(customers.id, booking.customerId))
        .limit(1);
      if (!row) return;
      const kinds = await kindsFor(tx, booking);
      await queueBookingMails(tx, deps, row.site, booking, row.customer, kinds);
      queued++;
    });
  if (queued > 0) deps.mail.wake();
  return { queued };
}

/**
 * Queues the reminder of every confirmed booking of a live site that starts within its site's
 * `reminderHours`. A reminder that has not gone out when the booking starts is given up.
 */
export async function queueBookingReminders(deps: JobDeps): Promise<{ queued: number }> {
  const now = deps.clock.now();
  const at = sql`${now.toISOString()}::timestamptz`;
  const reminderHours = sql`coalesce((select ${bookingSettings.reminderHours} from ${bookingSettings}
    where ${bookingSettings.siteId} = ${bookings.siteId}), ${defaultBookingSettings.reminderHours})`;
  const isDue = sql`${bookings.status} = 'confirmed'
    and ${bookings.reminderSentAt} is null
    and ${bookings.startsAt} > ${at}
    and ${bookings.startsAt} <= ${at} + make_interval(hours => ${reminderHours})
    and exists (select 1 from ${sites} where ${sites.id} = ${bookings.siteId}
      and ${sites.liveAt} is not null and ${sites.status} <> 'archived')
    and exists (select 1 from ${customers} where ${customers.id} = ${bookings.customerId} and ${customers.email} is not null)`;
  return queueDue(deps, isDue, bookings.startsAt, { reminderSentAt: now }, () => ({
    customer: "reminder",
  }));
}

/**
 * Queues the feedback request of every booking that took place and ended `feedbackDelayHours`
 * ago, on the live sites that ask for feedback, have it in their plan and a page the link leads to. Bookings
 * that ended before the site began to ask are left alone, and so are customers who have asked
 * for that. A request more than a week late is not sent.
 */
export async function queueFeedbackRequests(
  deps: JobDeps & Pick<ServiceDeps, "plans">,
): Promise<{ queued: number }> {
  const now = deps.clock.now();
  const excluded = await sitesWithout(deps.db, deps.plans, "feedback");
  const at = sql`${now.toISOString()}::timestamptz`;
  const late = sql`make_interval(days => ${FEEDBACK_LATE_DAYS})`;
  const dueAt = sql`${bookings.endsAt} + make_interval(hours => ${bookingSettings.feedbackDelayHours})`;
  const isDue = sql`${bookings.feedbackSentAt} is null
    and ${bookings.endsAt} <= ${at}
    and ${bookings.endsAt} > ${at} - ${late} - make_interval(hours => ${MAX_FEEDBACK_DELAY_HOURS})
    and ${bookings.status} in ('confirmed', 'completed')
    and ${bookings.askFeedback}
    and ${excluded.length > 0 ? notInArray(bookings.siteId, excluded) : sql`true`}
    and exists (select 1 from ${bookingSettings} where ${bookingSettings.siteId} = ${bookings.siteId}
      and ${bookings.endsAt} > ${bookingSettings.feedbackSince}
      and ${dueAt} <= ${at} and ${dueAt} > ${at} - ${late})
    and exists (select 1 from ${customers} where ${customers.id} = ${bookings.customerId}
      and ${customers.email} is not null and not ${customers.feedbackOptOut})
    and not exists (select 1 from ${bookingFeedback} where ${bookingFeedback.bookingId} = ${bookings.id})
    and exists (select 1 from ${sites} inner join ${snapshots} on ${snapshots.id} = ${sites.publishedSnapshotId}
      where ${sites.id} = ${bookings.siteId} and ${sites.liveAt} is not null
      and ${sites.status} <> 'archived' and ${snapshotHasBooking})`;
  return queueDue(
    deps,
    isDue,
    bookings.endsAt,
    { feedbackSentAt: now },
    async (tx, { siteId, endsAt }) => {
      const { feedbackDelayHours } = await readBookingSettings(tx, siteId);
      const lateMs = feedbackDelayHours * HOUR_MS + FEEDBACK_LATE_DAYS * DAY_MS;
      return { customer: "feedback", expiresAt: new Date(endsAt.getTime() + lateMs) };
    },
  );
}

/**
 * Deletes the customers of every site, with their bookings and notes, that nothing has
 * touched for `retentionDays`: no change to them, no booking made or starting, and no
 * note written since. One to follow up is kept until that day has passed. When another process is purging it does nothing and answers
 * `skipped`.
 */
export async function purgeCustomers(
  db: ServiceDeps["db"],
  options: { retentionDays: number; now: Date; actor: Actor },
): Promise<{ deleted: number; skipped: boolean }> {
  const before = new Date(options.now.getTime() - options.retentionDays * DAY_MS);
  const cutoff = sql`${before.toISOString()}::timestamptz`;
  return db.transaction(async (tx) => {
    const [lock] = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(${PURGE_LOCK_KEY}) as locked`,
    );
    if (!lock?.locked) return { deleted: 0, skipped: true };
    const deleted = await tx
      .delete(customers)
      .where(
        sql`${customers.updatedAt} < ${cutoff}
          and (${customers.followUpOn} is null or ${customers.followUpOn} < ${osloDateOf(options.now)})
          and not exists (select 1 from ${bookings} where ${bookings.customerId} = ${customers.id}
            and (${bookings.startsAt} >= ${cutoff} or ${bookings.updatedAt} >= ${cutoff}))
          and not exists (select 1 from ${customerNotes} where ${customerNotes.customerId} = ${customers.id}
            and ${customerNotes.updatedAt} >= ${cutoff})`,
      )
      .returning({ id: customers.id, siteId: customers.siteId });
    if (deleted.length > 0)
      await recordAudit(tx, {
        actor: options.actor,
        action: "customer.purge",
        details: {
          deleted: deleted.length,
          retentionDays: options.retentionDays,
          before: before.toISOString(),
        },
      });
    return { deleted: deleted.length, skipped: false };
  });
}

/** Clears the hashed visitor addresses of bookings made over a day ago, which no rate limit counts any more. */
export async function forgetVisitorAddresses(
  db: ServiceDeps["db"],
  now: Date,
): Promise<{ cleared: number }> {
  const cleared = await db
    .update(bookings)
    // The booking itself is unchanged: its `updatedAt` decides how long the customer is kept.
    .set({ ipHash: null, updatedAt: sql`${bookings.updatedAt}` })
    .where(
      and(isNotNull(bookings.ipHash), lt(bookings.createdAt, new Date(now.getTime() - DAY_MS))),
    )
    .returning({ id: bookings.id });
  return { cleared: cleared.length };
}

/**
 * Queues due reminders and feedback requests every five minutes, and a minute after start and
 * then once a day purges old customers and clears old visitor addresses. Returns a function that stops both.
 */
export function scheduleBookingJobs(
  deps: Pick<ServiceDeps, "db" | "mail" | "logger" | "clock" | "bookings" | "plans">,
): () => void {
  const queueMails = () => {
    queueBookingReminders(deps).then(
      (result) => {
        if (result.queued > 0) deps.logger.info(result, "Booking reminders queued");
      },
      (error: unknown) => deps.logger.error({ err: error }, "Booking reminders failed"),
    );
    queueFeedbackRequests(deps).then(
      (result) => {
        if (result.queued > 0) deps.logger.info(result, "Feedback requests queued");
      },
      (error: unknown) => deps.logger.error({ err: error }, "Feedback requests failed"),
    );
  };
  const purge = () => {
    purgeCustomers(deps.db, {
      retentionDays: deps.bookings.retentionDays,
      now: deps.clock.now(),
      actor: { kind: "system", name: "customer-retention" },
    }).then(
      (result) => deps.logger.info(result, "Customer retention ran"),
      (error: unknown) => deps.logger.error({ err: error }, "Customer retention failed"),
    );
    forgetVisitorAddresses(deps.db, deps.clock.now()).then(
      (result) => deps.logger.info(result, "Visitor addresses of bookings cleared"),
      (error: unknown) => deps.logger.error({ err: error }, "Clearing visitor addresses failed"),
    );
  };
  const mails = setInterval(queueMails, MAIL_INTERVAL_MS);
  mails.unref();
  let daily: NodeJS.Timeout | undefined;
  const first = setTimeout(() => {
    queueMails();
    purge();
    daily = setInterval(purge, DAY_MS);
    daily.unref();
  }, 60_000);
  first.unref();
  return () => {
    clearInterval(mails);
    clearTimeout(first);
    clearInterval(daily);
  };
}
