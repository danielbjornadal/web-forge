import {
  and,
  type Booking,
  type BookingFeedback,
  bookingBlocks,
  bookingFeedback,
  bookingSettings,
  bookings,
  type Customer,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  or,
  type Site,
  snapshots,
  sql,
} from "@forge/db";
import type { OpeningHours } from "@forge/schema";
import type { DbOrTx } from "../db";
import { bookingMailProblems, type MailProblem } from "../mail/queue";
import type { BusyTime } from "./slots";

/** How a site takes bookings; a site that never set them up has these. */
export type BookingSettingsView = {
  enabled: boolean;
  slotIntervalMinutes: number;
  minNoticeMinutes: number;
  horizonDays: number;
  cancelNoticeHours: number;
  reminderHours: number;
  /** Customers are asked for feedback after their booking. */
  feedbackEnabled: boolean;
  feedbackDelayHours: number;
  feedbackAutoPublish: boolean;
  notifyEmail: string | null;
  hours: OpeningHours | null;
};

export const defaultBookingSettings: BookingSettingsView = {
  enabled: false,
  slotIntervalMinutes: 15,
  minNoticeMinutes: 120,
  horizonDays: 60,
  cancelNoticeHours: 24,
  reminderHours: 24,
  feedbackEnabled: false,
  feedbackDelayHours: 24,
  feedbackAutoPublish: false,
  notifyEmail: null,
  hours: null,
};

/** A week, so a request never comes long after the visit it is about. */
export const MAX_FEEDBACK_DELAY_HOURS = 168;

/** How long after it was due, or staff asked for it, a feedback request may still go out. */
export const FEEDBACK_LATE_DAYS = 7;

/** Whether the visit is over and nothing says it did not happen, so the customer can have an opinion of it. */
export const tookPlace = (booking: Pick<Booking, "status" | "endsAt">, now: Date): boolean =>
  (booking.status === "confirmed" || booking.status === "completed") &&
  booking.endsAt.getTime() <= now.getTime();

/** Whether a snapshot has a page with a booking section, where links to a booking lead. */
export const snapshotHasBooking = sql<boolean>`jsonb_path_exists(${snapshots.document}, '$.pages[*].sections[*] ? (@.type == "booking")')`;

export async function readBookingSettings(
  db: DbOrTx,
  siteId: string,
): Promise<BookingSettingsView> {
  const [row] = await db
    .select()
    .from(bookingSettings)
    .where(eq(bookingSettings.siteId, siteId))
    .limit(1);
  if (!row) return defaultBookingSettings;
  return {
    enabled: row.enabled,
    slotIntervalMinutes: row.slotIntervalMinutes,
    minNoticeMinutes: row.minNoticeMinutes,
    horizonDays: row.horizonDays,
    cancelNoticeHours: row.cancelNoticeHours,
    reminderHours: row.reminderHours,
    feedbackEnabled: row.feedbackSince !== null,
    feedbackDelayHours: row.feedbackDelayHours,
    feedbackAutoPublish: row.feedbackAutoPublish,
    notifyEmail: row.notifyEmail,
    hours: row.hours,
  };
}

/** The opening hours of the site's published snapshot, which visitors see. */
export async function publishedOpeningHours(
  db: DbOrTx,
  site: Pick<Site, "publishedSnapshotId">,
): Promise<OpeningHours | null> {
  if (!site.publishedSnapshotId) return null;
  const [row] = await db
    .select({
      hours: sql<OpeningHours | null>`${snapshots.document}->'site'->'business'->'openingHours'`,
    })
    .from(snapshots)
    .where(eq(snapshots.id, site.publishedSnapshotId))
    .limit(1);
  return row?.hours ?? null;
}

/** The hours an employee takes bookings: their own, the site's booking hours, or its opening hours. */
export function employeeHours(
  employee: { hours: OpeningHours | null },
  settings: BookingSettingsView,
  openingHours: OpeningHours | null,
): OpeningHours | null {
  return employee.hours ?? settings.hours ?? openingHours;
}

/** Statuses of bookings that hold their time. */
export const busyStatuses = ["requested", "confirmed"] as const;

/**
 * Serialises the changes of a site's bookings until the transaction ends, so two
 * bookings cannot both take the last free time.
 */
export async function lockSiteBookings(tx: DbOrTx, siteId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`bookings:${siteId}`}, 0))`);
}

/**
 * The bookings and time off that keep the employees (or, for time off of the business,
 * everyone) busy between `from` and `to`, leaving out the booking `except`.
 */
export async function busyTimes(
  db: DbOrTx,
  siteId: string,
  employeeIds: string[],
  from: Date,
  to: Date,
  except?: string,
): Promise<BusyTime[]> {
  if (employeeIds.length === 0) return [];
  const booked = await db
    .select({
      id: bookings.id,
      employeeId: bookings.employeeId,
      serviceId: bookings.serviceId,
      arrivalWindow: bookings.arrivalWindow,
      startsAt: bookings.startsAt,
      endsAt: bookings.endsAt,
      busyUntil: bookings.busyUntil,
    })
    .from(bookings)
    .where(
      and(
        eq(bookings.siteId, siteId),
        inArray(bookings.employeeId, employeeIds),
        inArray(bookings.status, [...busyStatuses]),
        lt(bookings.startsAt, to),
        gt(bookings.busyUntil, from),
      ),
    );
  const blocked = await db
    .select({
      employeeId: bookingBlocks.employeeId,
      startsAt: bookingBlocks.startsAt,
      endsAt: bookingBlocks.endsAt,
    })
    .from(bookingBlocks)
    .where(
      and(
        eq(bookingBlocks.siteId, siteId),
        or(isNull(bookingBlocks.employeeId), inArray(bookingBlocks.employeeId, employeeIds)),
        lt(bookingBlocks.startsAt, to),
        gt(bookingBlocks.endsAt, from),
      ),
    );
  return [
    ...booked
      .filter((b) => b.id !== except)
      .map(({ employeeId, startsAt, endsAt, busyUntil, arrivalWindow, serviceId }) => ({
        employeeId,
        startsAt,
        endsAt: busyUntil,
        ...(arrivalWindow && serviceId && { window: { serviceId, endsAt } }),
      })),
    ...blocked,
  ];
}

export type BookingStatus = Booking["status"];

export type BookingView = {
  id: string;
  status: BookingStatus;
  source: Booking["source"];
  startsAt: string;
  endsAt: string;
  busyUntil: string;
  arrivalWindow: boolean;
  address: string | null;
  service: { id: string | null; name: string };
  employee: { id: string | null; name: string };
  customer: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    /** The customer has asked not to be asked for feedback. */
    feedbackOptOut: boolean;
  };
  comment: string | null;
  /** The name and phone the visitor gave, where the customer's record has others. */
  given: { name: string | null; phone: string | null };
  /** The consent text the visitor accepted. */
  consent: string | null;
  reminderSentAt: string | null;
  /** Whether the customer is asked for feedback afterwards, on a site that asks. */
  askFeedback: boolean;
  feedbackSentAt: string | null;
  /** What the customer answered. */
  feedback: Pick<BookingFeedback, "id" | "rating" | "comment" | "status"> | null;
  /** The e-mails about the booking that have failed and not gone out. */
  mailProblems: MailProblem[];
  createdAt: string;
  updatedAt: string;
};

/**
 * Bookings with their customers as staff see them, in the same order, with the feedback on
 * them and the e-mails about them that failed.
 */
export async function bookingViews(
  db: DbOrTx,
  rows: { booking: Booking; customer: Customer }[],
): Promise<BookingView[]> {
  const ids = rows.map(({ booking }) => booking.id);
  if (ids.length === 0) return [];
  const problems = await bookingMailProblems(db, ids);
  const given = await db
    .select({
      bookingId: bookingFeedback.bookingId,
      id: bookingFeedback.id,
      rating: bookingFeedback.rating,
      comment: bookingFeedback.comment,
      status: bookingFeedback.status,
    })
    .from(bookingFeedback)
    .where(inArray(bookingFeedback.bookingId, ids));
  const feedback = new Map(given.map(({ bookingId, ...rest }) => [bookingId, rest]));
  return rows.map(({ booking: row, customer }) => ({
    id: row.id,
    status: row.status,
    source: row.source,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    busyUntil: row.busyUntil.toISOString(),
    arrivalWindow: row.arrivalWindow,
    address: row.address,
    service: { id: row.serviceId, name: row.serviceName },
    employee: { id: row.employeeId, name: row.employeeName },
    customer: {
      id: customer.id,
      name: customer.name,
      email: customer.email,
      phone: customer.phone,
      feedbackOptOut: customer.feedbackOptOut,
    },
    comment: row.comment,
    given: { name: row.givenName, phone: row.givenPhone },
    consent: row.consent,
    reminderSentAt: row.reminderSentAt?.toISOString() ?? null,
    askFeedback: row.askFeedback,
    feedbackSentAt: row.feedbackSentAt?.toISOString() ?? null,
    feedback: feedback.get(row.id) ?? null,
    mailProblems: problems.get(row.id) ?? [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }));
}

/** One booking as staff see it. */
export async function bookingView(
  db: DbOrTx,
  booking: Booking,
  customer: Customer,
): Promise<BookingView> {
  const [view] = await bookingViews(db, [{ booking, customer }]);
  if (!view) throw new Error("No view of the booking");
  return view;
}
