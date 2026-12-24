import {
  and,
  asc,
  type BookingBlock,
  bookingBlocks,
  bookingEmployees,
  eq,
  gt,
  lt,
} from "@forge/db";
import { z } from "zod";
import { authorizeSite } from "../../auth/authorize";
import { actorLabel, type Principal } from "../../auth/principal";
import { AppError } from "../../errors";
import { recordAudit } from "../audit";
import { isUuid } from "../db";
import type { ServiceDeps } from "../deps";
import { lockSiteBookings } from "./common";

/** Time off of one employee or of the whole business, which no booking may overlap. */

export type BlockView = {
  id: string;
  employeeId: string | null;
  startsAt: string;
  endsAt: string;
  note: string | null;
  createdAt: string;
};

function blockView(row: BookingBlock): BlockView {
  return {
    id: row.id,
    employeeId: row.employeeId,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Aborts when it is no time, so that a period is compared only when both of its times are. */
const isoInstant = z.iso.datetime({ offset: true, abort: true }).transform((v) => new Date(v));

const blockNotFound = () => new AppError("not_found", "Time off not found");

const YEAR_MS = 366 * 86_400_000;

export const listBlocksQuerySchema = z
  .strictObject({ from: isoInstant, to: isoInstant })
  .refine((q) => q.from < q.to && q.to.getTime() - q.from.getTime() <= YEAR_MS, {
    message: "From is before to, within a year",
    path: ["to"],
  });

export type ListBlocksQuery = z.input<typeof listBlocksQuerySchema>;

/** Time off that overlaps `from` to `to`, earliest first. */
export async function listBlocks(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  query: ListBlocksQuery,
): Promise<BlockView[]> {
  const { from, to } = listBlocksQuerySchema.parse(query);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  const rows = await deps.db
    .select()
    .from(bookingBlocks)
    .where(
      and(
        eq(bookingBlocks.siteId, site.id),
        lt(bookingBlocks.startsAt, to),
        gt(bookingBlocks.endsAt, from),
      ),
    )
    .orderBy(asc(bookingBlocks.startsAt), asc(bookingBlocks.id))
    .limit(1000);
  return rows.map(blockView);
}

export const createBlockInputSchema = z
  .strictObject({
    /** Null or absent: the whole business. */
    employeeId: z.string().nullable().optional(),
    startsAt: isoInstant,
    endsAt: isoInstant,
    note: z.string().trim().max(200).nullable().optional(),
  })
  .refine((b) => b.startsAt < b.endsAt && b.endsAt.getTime() - b.startsAt.getTime() <= YEAR_MS, {
    message: "Time off ends after it starts, within a year",
    path: ["endsAt"],
  });

export type CreateBlockInput = z.input<typeof createBlockInputSchema>;

/** Adds time off; bookings it overlaps stay as they are, and no new ones are offered then. */
export async function createBlock(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  input: CreateBlockInput,
): Promise<BlockView> {
  const data = createBlockInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  const employeeId = data.employeeId ?? null;
  return deps.db.transaction(async (tx) => {
    await lockSiteBookings(tx, site.id);
    if (employeeId !== null) {
      const [employee] = isUuid(employeeId)
        ? await tx
            .select({ id: bookingEmployees.id })
            .from(bookingEmployees)
            .where(and(eq(bookingEmployees.id, employeeId), eq(bookingEmployees.siteId, site.id)))
            .limit(1)
        : [];
      if (!employee) throw new AppError("not_found", "Employee not found");
    }
    const [row] = await tx
      .insert(bookingBlocks)
      .values({
        siteId: site.id,
        employeeId,
        startsAt: data.startsAt,
        endsAt: data.endsAt,
        note: data.note ?? null,
        createdBy: actorLabel(principal),
      })
      .returning();
    if (!row) throw new Error("Insert returned no row");
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking_block.create",
      details: { blockId: row.id, employeeId },
    });
    return blockView(row);
  });
}

export async function deleteBlock(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  blockId: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  if (!isUuid(blockId)) throw blockNotFound();
  await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .delete(bookingBlocks)
      .where(and(eq(bookingBlocks.id, blockId), eq(bookingBlocks.siteId, site.id)))
      .returning({ id: bookingBlocks.id });
    if (!row) throw blockNotFound();
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking_block.delete",
      details: { blockId },
    });
  });
}
