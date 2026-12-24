import {
  and,
  type BookingFeedback,
  bookingFeedback,
  bookings,
  count,
  customers,
  desc,
  eq,
  feedbackStatuses,
  isNotNull,
} from "@forge/db";
import { osloDateOf, type Reviews } from "@forge/schema";
import { z } from "zod";
import { authorizeSite } from "../../auth/authorize";
import type { Principal } from "../../auth/principal";
import { AppError } from "../../errors";
import { recordAudit } from "../audit";
import { type DbOrTx, isUuid } from "../db";
import type { ServiceDeps } from "../deps";
import { readBookingSettings } from "./common";

/**
 * The feedback customers have given on their bookings, as staff handle it: they publish the
 * comments customers let the website show, take them off it again, and delete feedback.
 * Everything needs `bookings`.
 */

export type FeedbackView = {
  id: string;
  status: BookingFeedback["status"];
  rating: number;
  comment: string | null;
  /** The name the website shows with the comment. */
  displayName: string | null;
  booking: { id: string; startsAt: string; service: string; employee: string };
  customer: { id: string; name: string };
  createdAt: string;
  updatedAt: string;
};

const selected = {
  feedback: bookingFeedback,
  booking: {
    id: bookings.id,
    startsAt: bookings.startsAt,
    service: bookings.serviceName,
    employee: bookings.employeeName,
  },
  customer: { id: customers.id, name: customers.name },
};

const select = (db: DbOrTx) =>
  db
    .select(selected)
    .from(bookingFeedback)
    .innerJoin(bookings, eq(bookings.id, bookingFeedback.bookingId))
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .$dynamic();

type Row = {
  feedback: BookingFeedback;
  booking: { id: string; startsAt: Date; service: string; employee: string };
  customer: { id: string; name: string };
};

const view = ({ feedback, booking, customer }: Row): FeedbackView => ({
  id: feedback.id,
  status: feedback.status,
  rating: feedback.rating,
  comment: feedback.comment,
  displayName: feedback.displayName,
  booking: { ...booking, startsAt: booking.startsAt.toISOString() },
  customer,
  createdAt: feedback.createdAt.toISOString(),
  updatedAt: feedback.updatedAt.toISOString(),
});

export const listFeedbackQuerySchema = z.strictObject({
  status: z.enum(feedbackStatuses).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListFeedbackQuery = z.input<typeof listFeedbackQuerySchema>;

/** The site's feedback, newest first, and how much matches in all. */
export async function listFeedback(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  query: ListFeedbackQuery,
): Promise<{ items: FeedbackView[]; total: number }> {
  const { status, limit, offset } = listFeedbackQuerySchema.parse(query);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  const where = and(
    eq(bookingFeedback.siteId, site.id),
    status && eq(bookingFeedback.status, status),
  );
  const rows = await select(deps.db)
    .where(where)
    .orderBy(desc(bookingFeedback.createdAt), desc(bookingFeedback.id))
    .limit(limit)
    .offset(offset);
  const [total] = await deps.db.select({ n: count() }).from(bookingFeedback).where(where);
  return { items: rows.map(view), total: total?.n ?? 0 };
}

const feedbackNotFound = () => new AppError("not_found", "Feedback not found");

/** The feedback of the site, locked until the transaction ends. */
async function lockFeedback(tx: DbOrTx, siteId: string, feedbackId: string): Promise<Row> {
  if (!isUuid(feedbackId)) throw feedbackNotFound();
  const [row] = await select(tx)
    .where(and(eq(bookingFeedback.id, feedbackId), eq(bookingFeedback.siteId, siteId)))
    .for("update", { of: bookingFeedback });
  if (!row) throw feedbackNotFound();
  return row;
}

export const updateFeedbackInputSchema = z.strictObject({
  status: z.enum(["published", "hidden"]),
});

export type UpdateFeedbackInput = z.input<typeof updateFeedbackInputSchema>;

/**
 * Publishes a comment on the website or takes it off. Private feedback is refused with
 * `409 conflict` and `details.reason` `feedback_private`: the customer did not let the website
 * show it, or wrote no comment.
 */
export async function updateFeedback(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  feedbackId: string,
  input: UpdateFeedbackInput,
): Promise<FeedbackView> {
  const { status } = updateFeedbackInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  return deps.db.transaction(async (tx) => {
    const row = await lockFeedback(tx, site.id, feedbackId);
    const from = row.feedback.status;
    if (from === "private")
      throw new AppError("conflict", "The customer has not let the website show this", {
        reason: "feedback_private",
      });
    if (from === status) return view(row);
    const [feedback] = await tx
      .update(bookingFeedback)
      .set({ status })
      .where(eq(bookingFeedback.id, row.feedback.id))
      .returning();
    if (!feedback) throw feedbackNotFound();
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking_feedback.update_status",
      details: { feedbackId, bookingId: row.booking.id, from, to: status },
    });
    return view({ ...row, feedback });
  });
}

/** Deletes feedback for good. The customer is not asked about the booking again. */
export async function deleteFeedback(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  feedbackId: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  await deps.db.transaction(async (tx) => {
    const { booking } = await lockFeedback(tx, site.id, feedbackId);
    await tx.delete(bookingFeedback).where(eq(bookingFeedback.id, feedbackId));
    // Without this the link in the customer's e-mail would take another answer.
    await tx.update(bookings).set({ askFeedback: false }).where(eq(bookings.id, booking.id));
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking_feedback.delete",
      details: { feedbackId, bookingId: booking.id },
    });
  });
}

/**
 * The newest published comments of a site as its visitors see them: the name the customer chose
 * to show and the month, never who the customer is or what they booked.
 */
export async function publishedReviews(
  db: DbOrTx,
  siteId: string,
  limit: number,
): Promise<Reviews> {
  const rows = await db
    .select()
    .from(bookingFeedback)
    .where(
      and(
        eq(bookingFeedback.siteId, siteId),
        eq(bookingFeedback.status, "published"),
        isNotNull(bookingFeedback.comment),
      ),
    )
    .orderBy(desc(bookingFeedback.createdAt), desc(bookingFeedback.id))
    .limit(limit);
  const { feedbackAutoPublish } = await readBookingSettings(db, siteId);
  return {
    moderated: !feedbackAutoPublish,
    items: rows.map((row) => ({
      rating: row.rating,
      comment: row.comment ?? "",
      ...(row.displayName && { author: row.displayName }),
      month: osloDateOf(row.createdAt).slice(0, 7),
    })),
  };
}
