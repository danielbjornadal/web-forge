import {
  and,
  asc,
  bookingSettings,
  bookings,
  customerNotes,
  customers,
  eq,
  isNotNull,
  lt,
  sites,
  sql,
} from "@forge/db";
import type { Actor } from "../../auth/principal";
import { recordAudit } from "../audit";
import type { ServiceDeps } from "../deps";
import { mailErrorCode } from "../forms/mailer";
import { mailFacts } from "./bookings";
import { defaultBookingSettings } from "./common";
import type { LinkSettings } from "./links";
import { customerMail } from "./mail";

const DAY_MS = 86_400_000;
const REMINDER_INTERVAL_MS = 5 * 60_000;
/** Reminders sent per run at most; the rest go out on the next runs. */
const REMINDER_BATCH = 500;
/** Key of the advisory lock that lets one purge of customers run at a time across processes. */
const PURGE_LOCK_KEY = 7_241_806_002;

type JobDeps = Pick<ServiceDeps, "db" | "mailer" | "logger"> & { bookings: LinkSettings };

/**
 * Sends the reminder of every confirmed booking of a live site that starts within its
 * site's `reminderHours`. Each booking is marked in the statement that claims it, right
 * before its e-mail, so two processes never send the same reminder and a booking changed
 * meanwhile is skipped; a reminder whose e-mail fails is unmarked and tried again on the
 * next run.
 */
export async function sendBookingReminders(deps: JobDeps, now: Date): Promise<{ sent: number }> {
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
  const due = await deps.db
    .select({ id: bookings.id })
    .from(bookings)
    .where(isDue)
    .orderBy(asc(bookings.startsAt))
    .limit(REMINDER_BATCH);
  let sent = 0;
  for (const { id } of due) {
    const [claimed] = await deps.db
      .update(bookings)
      .set({ reminderSentAt: now })
      .where(and(eq(bookings.id, id), isDue))
      .returning({ id: bookings.id });
    if (!claimed) continue;
    const [row] = await deps.db
      .select({ booking: bookings, customer: customers, site: sites })
      .from(bookings)
      .innerJoin(customers, eq(customers.id, bookings.customerId))
      .innerJoin(sites, eq(sites.id, bookings.siteId))
      .where(eq(bookings.id, id))
      .limit(1);
    if (!row?.customer.email) continue;
    const { booking, customer, site } = row;
    try {
      await deps.mailer.send(
        customerMail(
          "reminder",
          row.customer.email,
          await mailFacts(deps, site, booking, customer),
        ),
      );
      sent++;
    } catch (error) {
      deps.logger.warn(
        { siteId: site.id, bookingId: booking.id, code: mailErrorCode(error) },
        "Booking reminder failed; it is tried again on the next run",
      );
      await deps.db.update(bookings).set({ reminderSentAt: null }).where(eq(bookings.id, id));
    }
  }
  return { sent };
}

/**
 * Deletes the customers of every site, with their bookings and notes, that nothing has
 * touched for `retentionDays`: no change to them, no booking made or starting, and no
 * note written since. When another process is purging it does nothing and answers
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
 * Sends due reminders every five minutes, and a minute after start and then once a day
 * purges old customers and clears old visitor addresses. Returns a function that stops both.
 */
export function scheduleBookingJobs(
  deps: Pick<ServiceDeps, "db" | "mailer" | "logger" | "clock" | "bookings">,
): () => void {
  const remind = () => {
    sendBookingReminders(deps, deps.clock.now()).then(
      (result) => {
        if (result.sent > 0) deps.logger.info(result, "Booking reminders sent");
      },
      (error: unknown) => deps.logger.error({ err: error }, "Booking reminders failed"),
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
  const reminders = setInterval(remind, REMINDER_INTERVAL_MS);
  reminders.unref();
  let daily: NodeJS.Timeout | undefined;
  const first = setTimeout(() => {
    remind();
    purge();
    daily = setInterval(purge, DAY_MS);
    daily.unref();
  }, 60_000);
  first.unref();
  return () => {
    clearInterval(reminders);
    clearTimeout(first);
    clearInterval(daily);
  };
}
