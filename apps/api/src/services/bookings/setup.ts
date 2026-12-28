import {
  and,
  asc,
  type BookingEmployee,
  type BookingService,
  bookingEmployeeServices,
  bookingEmployees,
  bookingServices,
  bookingSettings,
  bookings,
  count,
  eq,
  gt,
  inArray,
  max,
  sites,
  snapshots,
  sql,
} from "@forge/db";
import { openingHoursSchema } from "@forge/schema";
import { z } from "zod";
import { authorizeSite, type SiteRow } from "../../auth/authorize";
import type { Principal } from "../../auth/principal";
import { AppError } from "../../errors";
import { recordAudit } from "../audit";
import { hasChange, noChange } from "../changes";
import { type DbOrTx, isUuid } from "../db";
import type { ServiceDeps } from "../deps";
import { countActiveEmployees, requireModule, requireRoom } from "../entitlements";
import {
  type BookingSettingsView,
  busyStatuses,
  lockSiteBookings,
  MAX_FEEDBACK_DELAY_HOURS,
  readBookingSettings,
  snapshotHasBooking,
} from "./common";

/**
 * Booking setup of a site: the rules, the services customers book and the employees who
 * do them. Anyone who may read the site reads it; changing it needs `bookings_setup`.
 */

export type ServiceView = {
  id: string;
  name: string;
  description: string | null;
  durationMinutes: number;
  arrivalWindowCapacity: number | null;
  bufferMinutes: number;
  price: string | null;
  confirmation: BookingService["confirmation"];
  active: boolean;
  position: number;
};

export type EmployeeView = {
  id: string;
  name: string;
  title: string | null;
  email: string | null;
  hours: BookingEmployee["hours"];
  active: boolean;
  position: number;
  serviceIds: string[];
};

export type BookingSetup = {
  settings: BookingSettingsView;
  services: ServiceView[];
  employees: EmployeeView[];
};

function serviceView(row: BookingService): ServiceView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    durationMinutes: row.durationMinutes,
    arrivalWindowCapacity: row.arrivalWindowCapacity,
    bufferMinutes: row.bufferMinutes,
    price: row.price,
    confirmation: row.confirmation,
    active: row.active,
    position: row.position,
  };
}

function employeeView(row: BookingEmployee, serviceIds: string[]): EmployeeView {
  return {
    id: row.id,
    name: row.name,
    title: row.title,
    email: row.email,
    hours: row.hours,
    active: row.active,
    position: row.position,
    serviceIds,
  };
}

/** The site's services and employees in order, with the services of each employee. */
export async function loadSetup(db: DbOrTx, siteId: string): Promise<BookingSetup> {
  const services = await db
    .select()
    .from(bookingServices)
    .where(eq(bookingServices.siteId, siteId))
    .orderBy(asc(bookingServices.position), asc(bookingServices.createdAt));
  const employees = await db
    .select()
    .from(bookingEmployees)
    .where(eq(bookingEmployees.siteId, siteId))
    .orderBy(asc(bookingEmployees.position), asc(bookingEmployees.createdAt));
  const links =
    employees.length === 0
      ? []
      : await db
          .select()
          .from(bookingEmployeeServices)
          .where(
            inArray(
              bookingEmployeeServices.employeeId,
              employees.map((e) => e.id),
            ),
          );
  const order = new Map(services.map((s, i) => [s.id, i]));
  const servicesOf = (employeeId: string) =>
    links
      .filter((l) => l.employeeId === employeeId)
      .map((l) => l.serviceId)
      .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  return {
    settings: await readBookingSettings(db, siteId),
    services: services.map(serviceView),
    employees: employees.map((e) => employeeView(e, servicesOf(e.id))),
  };
}

export type SiteBookingSetup = BookingSetup & {
  /** Whether the published site has a page with a booking section, where links to a booking lead. */
  hasBookingPage: boolean;
  /** Since when customers are asked for feedback by themselves; null while they are not. */
  feedbackSince: string | null;
};

export async function getBookingSetup(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
): Promise<SiteBookingSetup> {
  const site = await authorizeSite(deps.db, principal, siteId, "read");
  const [published] = await deps.db
    .select({ hasBooking: snapshotHasBooking })
    .from(sites)
    .innerJoin(snapshots, eq(snapshots.id, sites.publishedSnapshotId))
    .where(eq(sites.id, site.id));
  const [asking] = await deps.db
    .select({ since: bookingSettings.feedbackSince })
    .from(bookingSettings)
    .where(eq(bookingSettings.siteId, site.id));
  return {
    ...(await loadSetup(deps.db, site.id)),
    hasBookingPage: published?.hasBooking ?? false,
    feedbackSince: asking?.since?.toISOString() ?? null,
  };
}

const nullableText = (maxLength: number) => z.string().trim().max(maxLength).nullable();

export const updateBookingSettingsInputSchema = z.strictObject({
  enabled: z.boolean().optional(),
  slotIntervalMinutes: z.number().int().min(5).max(240).optional(),
  minNoticeMinutes: z.number().int().min(0).max(43_200).optional(),
  horizonDays: z.number().int().min(1).max(365).optional(),
  cancelNoticeHours: z.number().int().min(0).max(720).optional(),
  reminderHours: z.number().int().min(0).max(168).optional(),
  feedbackEnabled: z.boolean().optional(),
  feedbackDelayHours: z.number().int().min(0).max(MAX_FEEDBACK_DELAY_HOURS).optional(),
  feedbackAutoPublish: z.boolean().optional(),
  notifyEmail: z.email().max(254).nullable().optional(),
  hours: openingHoursSchema.nullable().optional(),
});

export type UpdateBookingSettingsInput = z.input<typeof updateBookingSettingsInputSchema>;

/**
 * Changes the fields sent; `null` clears `notifyEmail` and `hours`. Switching feedback on asks
 * about the bookings that end from then on.
 */
export async function updateBookingSettings(
  deps: Pick<ServiceDeps, "db" | "clock" | "plans">,
  principal: Principal,
  siteId: string,
  input: UpdateBookingSettingsInput,
): Promise<BookingSettingsView> {
  const { feedbackEnabled, ...data } = updateBookingSettingsInputSchema.parse(input);
  const now = deps.clock.now();
  const site = await authorizeSite(deps.db, principal, siteId, "bookings_setup");
  if (feedbackEnabled) requireModule(deps.plans, site, "feedback");
  return deps.db.transaction(async (tx) => {
    await lockSiteBookings(tx, site.id);
    await tx
      .insert(bookingSettings)
      .values({ siteId: site.id, ...data, feedbackSince: feedbackEnabled ? now : null })
      .onConflictDoUpdate({
        target: bookingSettings.siteId,
        set: {
          ...data,
          ...(feedbackEnabled !== undefined && {
            feedbackSince: feedbackEnabled
              ? sql`coalesce(${bookingSettings.feedbackSince}, ${now.toISOString()}::timestamptz)`
              : null,
          }),
          updatedAt: new Date(),
        },
      });
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking_settings.update",
      details: { fields: Object.keys(input) },
    });
    return readBookingSettings(tx, site.id);
  });
}

export const serviceInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  description: nullableText(500).optional(),
  durationMinutes: z.number().int().min(5).max(720),
  arrivalWindowCapacity: z.number().int().min(1).max(50).nullable().optional(),
  bufferMinutes: z.number().int().min(0).max(240).optional(),
  price: nullableText(40).optional(),
  confirmation: z.enum(["automatic", "manual"]).optional(),
  active: z.boolean().optional(),
  position: z.number().int().min(0).max(10_000).optional(),
});

export type ServiceInput = z.input<typeof serviceInputSchema>;

const serviceNotFound = () => new AppError("not_found", "Service not found");
const employeeNotFound = () => new AppError("not_found", "Employee not found");

/** The next position after the last of `table` on the site. */
async function nextPosition(
  tx: DbOrTx,
  table: typeof bookingServices | typeof bookingEmployees,
  siteId: string,
) {
  const [row] = await tx
    .select({ last: max(table.position) })
    .from(table)
    .where(eq(table.siteId, siteId));
  return row?.last === null || row?.last === undefined ? 0 : row.last + 1;
}

/**
 * The most services and employees a site has. Every website visitor asking for free times
 * makes the API work through each employee's hours on its main thread.
 */
const MAX_SERVICES = 100;
const MAX_EMPLOYEES = 50;

async function refuseBeyond(
  tx: DbOrTx,
  table: typeof bookingServices | typeof bookingEmployees,
  siteId: string,
  max: number,
  what: "services" | "employees",
) {
  const [row] = await tx.select({ n: count() }).from(table).where(eq(table.siteId, siteId));
  if ((row?.n ?? 0) >= max)
    throw new AppError("conflict", `A site has at most ${max} booking ${what}`, {
      reason: "limit",
      max,
    });
}

export async function createService(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  input: ServiceInput,
): Promise<ServiceView> {
  const data = serviceInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings_setup");
  return deps.db.transaction(async (tx) => {
    await refuseBeyond(tx, bookingServices, site.id, MAX_SERVICES, "services");
    const position = data.position ?? (await nextPosition(tx, bookingServices, site.id));
    const [row] = await tx
      .insert(bookingServices)
      .values({ ...data, siteId: site.id, position })
      .returning();
    if (!row) throw new Error("Insert returned no row");
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking_service.create",
      details: { serviceId: row.id },
    });
    return serviceView(row);
  });
}

export async function updateService(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  serviceId: string,
  input: Partial<ServiceInput>,
): Promise<ServiceView> {
  const data = serviceInputSchema.partial().refine(hasChange, noChange).parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings_setup");
  if (!isUuid(serviceId)) throw serviceNotFound();
  return deps.db.transaction(async (tx) => {
    await lockSiteBookings(tx, site.id);
    const [row] = await tx
      .update(bookingServices)
      .set(data)
      .where(and(eq(bookingServices.id, serviceId), eq(bookingServices.siteId, site.id)))
      .returning();
    if (!row) throw serviceNotFound();
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking_service.update",
      details: { serviceId, fields: Object.keys(data) },
    });
    return serviceView(row);
  });
}

/** Refuses to delete what upcoming bookings still hold; deactivating keeps it off the site. */
async function refuseUpcoming(
  tx: DbOrTx,
  siteId: string,
  column: typeof bookings.serviceId | typeof bookings.employeeId,
  id: string,
  now: Date,
) {
  const [row] = await tx
    .select({ n: count() })
    .from(bookings)
    .where(
      and(
        eq(bookings.siteId, siteId),
        eq(column, id),
        inArray(bookings.status, [...busyStatuses]),
        gt(bookings.startsAt, now),
      ),
    );
  if ((row?.n ?? 0) > 0)
    throw new AppError("conflict", "Upcoming bookings use it; deactivate it instead", {
      reason: "has_bookings",
      bookings: row?.n,
    });
}

export async function deleteService(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
  siteId: string,
  serviceId: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "bookings_setup");
  if (!isUuid(serviceId)) throw serviceNotFound();
  await deps.db.transaction(async (tx) => {
    await lockSiteBookings(tx, site.id);
    await refuseUpcoming(tx, site.id, bookings.serviceId, serviceId, deps.clock.now());
    const [row] = await tx
      .delete(bookingServices)
      .where(and(eq(bookingServices.id, serviceId), eq(bookingServices.siteId, site.id)))
      .returning({ id: bookingServices.id });
    if (!row) throw serviceNotFound();
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking_service.delete",
      details: { serviceId },
    });
  });
}

export const employeeInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  title: nullableText(120).optional(),
  email: z.email().max(254).nullable().optional(),
  hours: openingHoursSchema.nullable().optional(),
  active: z.boolean().optional(),
  position: z.number().int().min(0).max(10_000).optional(),
  serviceIds: z.array(z.string()).max(200).optional(),
});

export type EmployeeInput = z.input<typeof employeeInputSchema>;

/** Replaces the employee's services; every id must be a service of the site. */
async function setEmployeeServices(
  tx: DbOrTx,
  siteId: string,
  employeeId: string,
  serviceIds: string[],
): Promise<string[]> {
  const ids = [...new Set(serviceIds)];
  const known =
    ids.length === 0 || !ids.every(isUuid)
      ? []
      : await tx
          .select({ id: bookingServices.id })
          .from(bookingServices)
          .where(and(eq(bookingServices.siteId, siteId), inArray(bookingServices.id, ids)));
  const unknown = ids.filter((id) => !known.some((k) => k.id === id));
  if (unknown.length > 0)
    throw new AppError(
      "validation_failed",
      "No such service",
      unknown.map((id) => ({ path: ["serviceIds", ids.indexOf(id)], message: "No such service" })),
    );
  await tx
    .delete(bookingEmployeeServices)
    .where(eq(bookingEmployeeServices.employeeId, employeeId));
  if (ids.length > 0)
    await tx
      .insert(bookingEmployeeServices)
      .values(ids.map((serviceId) => ({ employeeId, serviceId })));
  return ids;
}

async function servicesOf(tx: DbOrTx, employeeId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: bookingEmployeeServices.serviceId })
    .from(bookingEmployeeServices)
    .where(eq(bookingEmployeeServices.employeeId, employeeId));
  return rows.map((r) => r.id);
}

/** Refuses more employees who take bookings than the site's plan allows; run under the booking lock. */
const requireRoomForEmployees = (deps: Pick<ServiceDeps, "plans">, tx: DbOrTx, site: SiteRow) =>
  requireRoom(deps.plans, site, "employees", () => countActiveEmployees(tx, site.id));

export async function createEmployee(
  deps: Pick<ServiceDeps, "db" | "plans">,
  principal: Principal,
  siteId: string,
  input: EmployeeInput,
): Promise<EmployeeView> {
  const { serviceIds = [], email, ...data } = employeeInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings_setup");
  return deps.db.transaction(async (tx) => {
    await lockSiteBookings(tx, site.id);
    await refuseBeyond(tx, bookingEmployees, site.id, MAX_EMPLOYEES, "employees");
    const position = data.position ?? (await nextPosition(tx, bookingEmployees, site.id));
    const [row] = await tx
      .insert(bookingEmployees)
      .values({ ...data, email: email?.toLowerCase() ?? null, siteId: site.id, position })
      .returning();
    if (!row) throw new Error("Insert returned no row");
    if (row.active) await requireRoomForEmployees(deps, tx, site);
    const ids = await setEmployeeServices(tx, site.id, row.id, serviceIds);
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking_employee.create",
      details: { employeeId: row.id },
    });
    return employeeView(row, ids);
  });
}

export async function updateEmployee(
  deps: Pick<ServiceDeps, "db" | "plans">,
  principal: Principal,
  siteId: string,
  employeeId: string,
  input: Partial<EmployeeInput>,
): Promise<EmployeeView> {
  const { serviceIds, email, ...data } = employeeInputSchema
    .partial()
    .refine(hasChange, noChange)
    .parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings_setup");
  if (!isUuid(employeeId)) throw employeeNotFound();
  return deps.db.transaction(async (tx) => {
    await lockSiteBookings(tx, site.id);
    const [before] = await tx
      .select({ active: bookingEmployees.active })
      .from(bookingEmployees)
      .where(and(eq(bookingEmployees.id, employeeId), eq(bookingEmployees.siteId, site.id)));
    const [row] = await tx
      .update(bookingEmployees)
      .set({
        ...data,
        ...(email !== undefined && { email: email?.toLowerCase() ?? null }),
        // Their services are not columns, and may be all that changes.
        updatedAt: new Date(),
      })
      .where(and(eq(bookingEmployees.id, employeeId), eq(bookingEmployees.siteId, site.id)))
      .returning();
    if (!row) throw employeeNotFound();
    if (row.active && !before?.active) await requireRoomForEmployees(deps, tx, site);
    const ids =
      serviceIds === undefined
        ? await servicesOf(tx, row.id)
        : await setEmployeeServices(tx, site.id, row.id, serviceIds);
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking_employee.update",
      details: { employeeId, fields: Object.keys(input) },
    });
    return employeeView(row, ids);
  });
}

export async function deleteEmployee(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
  siteId: string,
  employeeId: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "bookings_setup");
  if (!isUuid(employeeId)) throw employeeNotFound();
  await deps.db.transaction(async (tx) => {
    await lockSiteBookings(tx, site.id);
    await refuseUpcoming(tx, site.id, bookings.employeeId, employeeId, deps.clock.now());
    const [row] = await tx
      .delete(bookingEmployees)
      .where(and(eq(bookingEmployees.id, employeeId), eq(bookingEmployees.siteId, site.id)))
      .returning({ id: bookingEmployees.id });
    if (!row) throw employeeNotFound();
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking_employee.delete",
      details: { employeeId },
    });
  });
}
