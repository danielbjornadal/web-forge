import {
  and,
  asc,
  type Booking,
  type BookingEmployee,
  type BookingService,
  bookingEmployeeServices,
  bookingEmployees,
  bookingFeedback,
  bookingServices,
  bookingStatuses,
  bookings,
  type Customer,
  count,
  customers,
  eq,
  gte,
  inArray,
  isLive,
  lt,
  type Site,
  type SQL,
} from "@forge/db";
import type { OpeningHours, SiteSettings } from "@forge/schema";
import { addDays, daysBetween, osloInstant } from "@forge/schema";
import { z } from "zod";
import { authorizeSite } from "../../auth/authorize";
import { actorLabel, type Principal } from "../../auth/principal";
import { AppError } from "../../errors";
import { recordAudit } from "../audit";
import { hasChange } from "../changes";
import { type DbOrTx, isUuid } from "../db";
import type { ServiceDeps } from "../deps";
import { bookingMailStatus, dropBookingMail, type NewMail, queueMail } from "../mail/queue";
import {
  type BookingSettingsView,
  type BookingStatus,
  type BookingView,
  bookingView,
  bookingViews,
  busyStatuses,
  busyTimes,
  employeeHours,
  FEEDBACK_LATE_DAYS,
  lockSiteBookings,
  publishedOpeningHours,
  readBookingSettings,
  tookPlace,
} from "./common";
import { type ContactDetails, customerForBooking } from "./customers";
import { type LinkSettings, manageUrl } from "./links";
import {
  type BookingMailFacts,
  type CustomerMailKind,
  customerMail,
  type StaffMailKind,
  staffMail,
} from "./mail";
import { type DaySlots, freeSlots, hasCapacity, type SlotRules } from "./slots";

/**
 * Bookings of a site as staff handle them: the calendar, booking for a customer, moving,
 * confirming, declining, cancelling and marking them completed or no-show. Everything
 * needs `bookings`.
 */

const bookingNotFound = () => new AppError("not_found", "Booking not found");

/** The statuses a booking may change to from each status. */
const transitions: Record<BookingStatus, readonly BookingStatus[]> = {
  requested: ["confirmed", "declined", "cancelled"],
  confirmed: ["cancelled", "completed", "no_show"],
  completed: ["confirmed"],
  no_show: ["confirmed"],
  declined: [],
  cancelled: [],
};

const isoInstant = z.iso.datetime({ offset: true }).transform((v) => new Date(v));

export const listBookingsQuerySchema = z.strictObject({
  from: isoInstant.optional(),
  to: isoInstant.optional(),
  status: z
    .string()
    .transform((v) => v.split(","))
    .pipe(z.array(z.enum(bookingStatuses)))
    .optional(),
  employeeId: z.string().optional(),
  customerId: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListBookingsQuery = z.input<typeof listBookingsQuerySchema>;

/** Bookings starting from `from` until before `to`, earliest first. */
export async function listBookings(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  query: ListBookingsQuery,
): Promise<{ items: BookingView[]; total: number }> {
  const q = listBookingsQuerySchema.parse(query);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  if ((q.employeeId && !isUuid(q.employeeId)) || (q.customerId && !isUuid(q.customerId)))
    return { items: [], total: 0 };
  const conditions: (SQL | undefined)[] = [
    eq(bookings.siteId, site.id),
    q.from && gte(bookings.startsAt, q.from),
    q.to && lt(bookings.startsAt, q.to),
    q.status && inArray(bookings.status, q.status),
    q.employeeId ? eq(bookings.employeeId, q.employeeId) : undefined,
    q.customerId ? eq(bookings.customerId, q.customerId) : undefined,
  ];
  const where = and(...conditions);
  const rows = await deps.db
    .select({ booking: bookings, customer: customers })
    .from(bookings)
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .where(where)
    .orderBy(asc(bookings.startsAt), asc(bookings.id))
    .limit(q.limit)
    .offset(q.offset);
  const [total] = await deps.db.select({ n: count() }).from(bookings).where(where);
  return { items: await bookingViews(deps.db, rows), total: total?.n ?? 0 };
}

async function findBooking(db: DbOrTx, siteId: string, bookingId: string, lock = false) {
  if (!isUuid(bookingId)) throw bookingNotFound();
  const query = db
    .select({ booking: bookings, customer: customers })
    .from(bookings)
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .where(and(eq(bookings.id, bookingId), eq(bookings.siteId, siteId)))
    .limit(1);
  const [row] = lock ? await query.for("update", { of: bookings }) : await query;
  if (!row) throw bookingNotFound();
  return row;
}

export async function getBooking(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  bookingId: string,
): Promise<BookingView> {
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  const { booking, customer } = await findBooking(deps.db, site.id, bookingId);
  return bookingView(deps.db, booking, customer);
}

/** The service of the site, refused when there is none or, with `active`, when it is inactive. */
export async function findService(
  db: DbOrTx,
  siteId: string,
  serviceId: string,
  active: boolean,
): Promise<BookingService> {
  const notFound = () => new AppError("not_found", "Service not found");
  if (!isUuid(serviceId)) throw notFound();
  const [row] = await db
    .select()
    .from(bookingServices)
    .where(and(eq(bookingServices.id, serviceId), eq(bookingServices.siteId, siteId)))
    .limit(1);
  if (!row || (active && !row.active)) throw notFound();
  return row;
}

/** The active employees of the site who do the service, in order, or the one asked for. */
export async function employeesFor(
  db: DbOrTx,
  siteId: string,
  serviceId: string,
  employeeId?: string,
): Promise<BookingEmployee[]> {
  if (employeeId !== undefined && !isUuid(employeeId)) return [];
  return db
    .select({ employee: bookingEmployees })
    .from(bookingEmployees)
    .innerJoin(
      bookingEmployeeServices,
      and(
        eq(bookingEmployeeServices.employeeId, bookingEmployees.id),
        eq(bookingEmployeeServices.serviceId, serviceId),
      ),
    )
    .where(
      and(
        eq(bookingEmployees.siteId, siteId),
        eq(bookingEmployees.active, true),
        employeeId ? eq(bookingEmployees.id, employeeId) : undefined,
      ),
    )
    .orderBy(asc(bookingEmployees.position), asc(bookingEmployees.createdAt))
    .then((rows) => rows.map((r) => r.employee));
}

/**
 * The free times of the service with the employees, from `from` to `to` (ISO dates).
 * `except` leaves out a booking being moved; `openingHours` replaces the published ones,
 * for a draft preview.
 */
export async function slotsFor(
  db: DbOrTx,
  site: Site,
  settings: BookingSettingsView,
  service: BookingService,
  employees: BookingEmployee[],
  range: { from: string; to: string },
  rules: SlotRules,
  now: Date,
  options: { except?: string | undefined; openingHours?: OpeningHours | null } = {},
): Promise<DaySlots[]> {
  const { except } = options;
  const openingHours =
    options.openingHours !== undefined
      ? options.openingHours
      : await publishedOpeningHours(db, site);
  const busy = await busyTimes(
    db,
    site.id,
    employees.map((e) => e.id),
    osloInstant(range.from, 0),
    new Date(osloInstant(addDays(range.to, 1), 0).getTime() + service.bufferMinutes * 60_000),
    except,
  );
  return freeSlots({
    ...rules,
    service,
    employees: employees.map((e) => ({
      id: e.id,
      hours: employeeHours(e, settings, openingHours),
    })),
    busy,
    now,
    ...range,
  });
}

/** Staff book at any free time of the coming year, however soon. */
const staffRules = (settings: BookingSettingsView): SlotRules => ({
  intervalMinutes: settings.slotIntervalMinutes,
  minNoticeMinutes: 0,
  horizonDays: 366,
});

const MAX_SLOT_DAYS = 42;

export const slotsQuerySchema = z
  .strictObject({
    serviceId: z.string(),
    employeeId: z.string().optional(),
    from: z.iso.date(),
    to: z.iso.date(),
    /** A booking being moved, whose own time counts as free. */
    except: z.string().optional(),
  })
  .refine((q) => q.from <= q.to && daysBetween(q.from, q.to) < MAX_SLOT_DAYS, {
    message: `From must not be after to, and at most ${MAX_SLOT_DAYS} days apart`,
    path: ["to"],
  });

export type SlotsQuery = z.input<typeof slotsQuerySchema>;

/** The free times of a service for staff booking for a customer. */
export async function bookingSlots(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
  siteId: string,
  query: SlotsQuery,
): Promise<{ days: DaySlots[] }> {
  const q = slotsQuerySchema.parse(query);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  const service = await findService(deps.db, site.id, q.serviceId, false);
  if (q.except) {
    const { booking } = await findBooking(deps.db, site.id, q.except);
    if (booking.serviceId !== service.id) throw bookingNotFound();
    // Moving a reservation keeps its original duration, buffer and appointment type.
    service.durationMinutes = (booking.endsAt.getTime() - booking.startsAt.getTime()) / 60_000;
    service.bufferMinutes = (booking.busyUntil.getTime() - booking.endsAt.getTime()) / 60_000;
    if (!booking.arrivalWindow) service.arrivalWindowCapacity = null;
  }
  const employees = await employeesFor(deps.db, site.id, service.id, q.employeeId);
  const settings = await readBookingSettings(deps.db, site.id);
  const days = await slotsFor(
    deps.db,
    site,
    settings,
    service,
    employees,
    { from: q.from, to: q.to },
    staffRules(settings),
    deps.clock.now(),
    { except: q.except },
  );
  return { days };
}

/** Recheck the employee's capacity under the site lock, including any buffer. */
async function requireCapacity(
  tx: DbOrTx,
  siteId: string,
  employeeId: string,
  service: { id: string | null; arrivalWindowCapacity: number | null },
  { startsAt, endsAt, busyUntil }: Pick<Booking, "startsAt" | "endsAt" | "busyUntil">,
  except?: string,
) {
  const busy = await busyTimes(tx, siteId, [employeeId], startsAt, busyUntil, except);
  if (!hasCapacity(busy, service, startsAt.getTime(), endsAt.getTime(), busyUntil.getTime()))
    throw new AppError("slot_taken", "The time is no longer free");
}

const contactSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  email: z.email().max(320).nullable().optional(),
  phone: z.string().trim().max(50).nullable().optional(),
});

export const createBookingInputSchema = z
  .strictObject({
    serviceId: z.string(),
    employeeId: z.string(),
    startsAt: isoInstant,
    customerId: z.string().optional(),
    customer: contactSchema.optional(),
    address: z.string().trim().max(300).nullable().optional(),
    comment: z.string().trim().max(1000).nullable().optional(),
    /** Ask the customer for feedback afterwards, on a site that asks; default true. */
    askFeedback: z.boolean().optional(),
    /** E-mail the customer a confirmation; default true. */
    notify: z.boolean().optional(),
  })
  .refine((v) => (v.customerId === undefined) !== (v.customer === undefined), {
    message: "Send either customerId or customer",
    path: ["customer"],
  });

export type CreateBookingInput = z.input<typeof createBookingInputSchema>;

export type NewBooking = {
  service: BookingService;
  employee: BookingEmployee;
  startsAt: Date;
  customer: Customer;
  status: "requested" | "confirmed";
  source: Booking["source"];
  address: string | null;
  comment: string | null;
  askFeedback?: boolean | undefined;
  createdBy: string;
  /** For a website booking: where and by whom it was made, and what they gave and accepted. */
  website?: Pick<
    Booking,
    "pagePath" | "submissionId" | "ipHash" | "givenName" | "givenPhone" | "consent"
  >;
};

/** Stores a booking once the time is free; run under the site's booking lock. */
export async function insertBooking(tx: DbOrTx, siteId: string, input: NewBooking) {
  const endsAt = new Date(input.startsAt.getTime() + input.service.durationMinutes * 60_000);
  const busyUntil = new Date(endsAt.getTime() + input.service.bufferMinutes * 60_000);
  const times = { startsAt: input.startsAt, endsAt, busyUntil };
  await requireCapacity(tx, siteId, input.employee.id, input.service, times);
  const [row] = await tx
    .insert(bookings)
    .values({
      siteId,
      customerId: input.customer.id,
      serviceId: input.service.id,
      employeeId: input.employee.id,
      serviceName: input.service.name,
      employeeName: input.employee.name,
      ...times,
      arrivalWindow: input.service.arrivalWindowCapacity !== null,
      status: input.status,
      source: input.source,
      address: input.address,
      comment: input.comment,
      askFeedback: input.askFeedback,
      createdBy: input.createdBy,
      ...input.website,
    })
    .returning();
  if (!row) throw new Error("Insert returned no row");
  return row;
}

/** A booking staff make for a customer: confirmed at once, at a free time of the employee. */
export async function createBooking(
  deps: Pick<ServiceDeps, "db" | "clock" | "mail" | "bookings" | "limits">,
  principal: Principal,
  siteId: string,
  input: CreateBookingInput,
): Promise<BookingView> {
  const data = createBookingInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  deps.limits?.take(principal, "booking_change");
  const { booking, customer } = await deps.db.transaction(async (tx) => {
    await lockSiteBookings(tx, site.id);
    const service = await findService(tx, site.id, data.serviceId, false);
    const [employee] = await employeesFor(tx, site.id, service.id, data.employeeId);
    if (!employee)
      throw new AppError("validation_failed", "The employee does not do this service", [
        { path: ["employeeId"], message: "The employee does not do this service" },
      ]);
    const customer = data.customerId
      ? await customerById(tx, site.id, data.customerId)
      : await customerForBooking(tx, site.id, data.customer as ContactDetails, "staff");
    const booking = await insertBooking(tx, site.id, {
      service,
      employee,
      startsAt: data.startsAt,
      customer,
      status: "confirmed",
      source: "studio",
      address: data.address || null,
      comment: data.comment ?? null,
      askFeedback: data.askFeedback,
      createdBy: actorLabel(principal),
    });
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking.create",
      details: { bookingId: booking.id, customerId: customer.id },
    });
    await queueBookingMails(tx, deps, site, booking, customer, {
      customer: data.notify === false ? undefined : "confirmed",
      employee: "new",
      actor: principal,
    });
    return { booking, customer };
  });
  deps.mail.wake();
  return bookingView(deps.db, booking, customer);
}

async function customerById(tx: DbOrTx, siteId: string, customerId: string): Promise<Customer> {
  const notFound = () => new AppError("not_found", "Customer not found");
  if (!isUuid(customerId)) throw notFound();
  const [row] = await tx
    .select()
    .from(customers)
    .where(and(eq(customers.id, customerId), eq(customers.siteId, siteId)))
    .limit(1);
  if (!row) throw notFound();
  return row;
}

export const updateBookingInputSchema = z
  .strictObject({
    status: z.enum(bookingStatuses).optional(),
    startsAt: isoInstant.optional(),
    employeeId: z.string().optional(),
    /** Ask the customer for feedback afterwards, on a site that asks. */
    askFeedback: z.boolean().optional(),
    /** E-mail the customer about the change; default true. */
    notify: z.boolean().optional(),
  })
  .refine(({ notify: _, ...changes }) => hasChange(changes), {
    message: "Send a status, a start, an employee or askFeedback",
  });

export type UpdateBookingInput = z.input<typeof updateBookingInputSchema>;

const customerKindFor: Partial<Record<BookingStatus, CustomerMailKind>> = {
  confirmed: "confirmed",
  declined: "declined",
  cancelled: "cancelled",
};

/** Changes a booking's status or whether to ask for feedback on it, or moves it to another start or employee. */
export async function updateBooking(
  deps: Pick<ServiceDeps, "db" | "clock" | "mail" | "bookings" | "limits">,
  principal: Principal,
  siteId: string,
  bookingId: string,
  input: UpdateBookingInput,
): Promise<BookingView> {
  const data = updateBookingInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  deps.limits?.take(principal, "booking_change");
  const { changed, customer } = await deps.db.transaction(async (tx) => {
    await lockSiteBookings(tx, site.id);
    const { booking, customer } = await findBooking(tx, site.id, bookingId, true);
    const moving = data.startsAt !== undefined || data.employeeId !== undefined;
    const status = data.status ?? booking.status;
    if (status !== booking.status && !transitions[booking.status].includes(status))
      throw new AppError("conflict", `A ${booking.status} booking cannot become ${status}`, {
        reason: "status",
        from: booking.status,
        to: status,
      });
    const askFeedback = data.askFeedback ?? booking.askFeedback;
    let changes: Partial<Booking> = { status, askFeedback };
    const holds = (s: BookingStatus) => (busyStatuses as readonly string[]).includes(s);
    if (moving) {
      if (status !== "requested" && status !== "confirmed")
        throw new AppError("conflict", `A ${status} booking cannot be moved`, {
          reason: "status",
          from: booking.status,
          to: status,
        });
      if (!booking.serviceId)
        throw new AppError("conflict", "The service no longer exists", {
          reason: "service_gone",
        });
      const employeeId = data.employeeId ?? booking.employeeId;
      if (!employeeId)
        throw new AppError("validation_failed", "Choose the employee to move the booking to", [
          { path: ["employeeId"], message: "Required, since the booking has no employee" },
        ]);
      const [employee] = await employeesFor(tx, site.id, booking.serviceId, employeeId);
      if (!employee)
        throw new AppError("validation_failed", "The employee does not do this service", [
          { path: ["employeeId"], message: "The employee does not do this service" },
        ]);
      const startsAt = data.startsAt ?? booking.startsAt;
      const length = booking.endsAt.getTime() - booking.startsAt.getTime();
      const hold = booking.busyUntil.getTime() - booking.startsAt.getTime();
      const busyUntil = new Date(startsAt.getTime() + hold);
      changes = {
        ...changes,
        startsAt,
        endsAt: new Date(startsAt.getTime() + length),
        busyUntil,
        employeeId: employee.id,
        employeeName: employee.name,
        reminderSentAt: null,
        feedbackSentAt: null,
      };
    }
    const target = { ...booking, ...changes };
    if (target.employeeId && holds(status) && (moving || !holds(booking.status))) {
      // Preserve the original window length and mode, but respect today's capacity.
      const service =
        booking.arrivalWindow && booking.serviceId
          ? await findService(tx, site.id, booking.serviceId, false)
          : { id: booking.serviceId, arrivalWindowCapacity: null };
      await requireCapacity(tx, site.id, target.employeeId, service, target, booking.id);
    }
    const store = async (values: Partial<Booking>) => {
      const [stored] = await tx
        .update(bookings)
        .set(values)
        .where(eq(bookings.id, booking.id))
        .returning();
      if (!stored) throw bookingNotFound();
      return stored;
    };
    let row = await store(changes);
    const statusChanged = row.status !== booking.status;
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: moving ? "booking.move" : statusChanged ? "booking.update_status" : "booking.update",
      details: {
        bookingId: booking.id,
        ...(statusChanged && { from: booking.status, to: status }),
        ...(askFeedback !== booking.askFeedback && { askFeedback }),
        ...(moving && { employeeChanged: row.employeeId !== booking.employeeId }),
      },
    });
    const moved =
      row.startsAt.getTime() !== booking.startsAt.getTime() ||
      row.employeeId !== booking.employeeId;
    const ended = row.status === "cancelled" || row.status === "declined";
    const customerKind = statusChanged ? customerKindFor[row.status] : moved ? "moved" : undefined;
    const employeeKind: StaffMailKind | undefined =
      statusChanged && ended ? "cancelled" : moved ? "moved" : undefined;
    const unasked = booking.feedbackSentAt !== null && !askFeedback;
    const request = await requestStatus(tx, row);
    // A feedback request that has not gone out is as right for a booking marked completed.
    const keepsRequest = request === "pending" && row.status === "completed" && !unasked;
    if ((statusChanged || moved || unasked) && !keepsRequest) {
      await dropBookingMail(tx, row.id, ["customer"]);
      // The customer has not been asked after all, and can be once the booking allows it.
      if (request === "pending" || request === "failed")
        row = await store({ feedbackSentAt: null });
    }
    // What staff have not been told yet is wrong once the time or the employee changes or the
    // booking ends; the business is then told of the booking as it is.
    const untold =
      moved || (statusChanged && ended)
        ? await dropBookingMail(tx, row.id, ["employee", "business"])
        : [];
    await queueBookingMails(tx, deps, site, row, customer, {
      customer: data.notify === false ? undefined : customerKind,
      employee: employeeKind,
      business: moved && !ended && untold.includes("business") ? "new" : undefined,
      actor: principal,
    });
    return { changed: row, customer };
  });
  deps.mail.wake();
  return bookingView(deps.db, changed, customer);
}

/** What became of the feedback request about the booking; undefined when there is none to tell of. */
const requestStatus = async (tx: DbOrTx, { id, feedbackSentAt }: Booking) =>
  feedbackSentAt ? bookingMailStatus(tx, id, "customer", feedbackSentAt) : undefined;

/**
 * E-mails the customer a feedback request about a booking that took place, however long ago and
 * also when it ended before the site began to ask. A customer is asked once about a booking,
 * and a request whose e-mail was given up does not count: refuses with `409 conflict` and
 * `details.reason` `feedback_asked` when they have been asked, and `feedback_closed` when they
 * cannot be or could not answer.
 */
export async function askForFeedback(
  deps: Pick<ServiceDeps, "db" | "clock" | "mail" | "bookings" | "limits">,
  principal: Principal,
  siteId: string,
  bookingId: string,
): Promise<BookingView> {
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  deps.limits?.take(principal, "booking_change");
  const now = deps.clock.now();
  const { row, customer } = await deps.db.transaction(async (tx) => {
    const { booking, customer } = await findBooking(tx, site.id, bookingId, true);
    const answers = await tx
      .select({ id: bookingFeedback.id })
      .from(bookingFeedback)
      .where(eq(bookingFeedback.bookingId, booking.id));
    const asked =
      booking.feedbackSentAt !== null && (await requestStatus(tx, booking)) !== "failed";
    if (asked || answers.length > 0)
      throw new AppError("conflict", "The customer has been asked about this booking", {
        reason: "feedback_asked",
      });
    const { feedbackEnabled } = await readBookingSettings(tx, site.id);
    const canAsk =
      feedbackEnabled &&
      isLive(site) &&
      tookPlace(booking, now) &&
      customer.email !== null &&
      !customer.feedbackOptOut &&
      (await manageUrl(tx, deps.bookings, site, booking)) !== undefined;
    if (!canAsk)
      throw new AppError("conflict", "The customer cannot be asked about this booking", {
        reason: "feedback_closed",
      });
    const [row] = await tx
      .update(bookings)
      // The link takes an answer only while the booking asks for one.
      .set({ askFeedback: true, feedbackSentAt: now })
      .where(eq(bookings.id, booking.id))
      .returning();
    if (!row) throw bookingNotFound();
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking.ask_feedback",
      details: { bookingId: booking.id },
    });
    await queueBookingMails(tx, deps, site, row, customer, {
      customer: "feedback",
      expiresAt: new Date(now.getTime() + FEEDBACK_LATE_DAYS * 86_400_000),
    });
    return { row, customer };
  });
  deps.mail.wake();
  return bookingView(deps.db, row, customer);
}

/**
 * The facts every e-mail about a booking states, from the site's settings and the booking,
 * with the link to see and cancel it when the site has a page to lead to.
 */
async function mailFacts(
  db: DbOrTx,
  links: LinkSettings,
  site: Site,
  booking: Booking,
  customer: Customer,
): Promise<BookingMailFacts> {
  const settings: SiteSettings = site.settings;
  const link = await manageUrl(db, links, site, booking);
  return {
    siteName: settings.business?.name || settings.name,
    locale: settings.locale,
    serviceName: booking.serviceName,
    employeeName: booking.employeeName,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    arrivalWindow: booking.arrivalWindow,
    customerName: customer.name,
    business: {
      ...(settings.business?.phone && { phone: settings.business.phone }),
      ...(settings.business?.email && { email: settings.business.email }),
    },
    ...(link && { manageUrl: link }),
  };
}

export type BookingMailKinds = {
  customer?: CustomerMailKind | undefined;
  employee?: StaffMailKind | undefined;
  /** Told to the site's booking address, or its business e-mail. */
  business?: StaffMailKind | undefined;
  actor?: Principal;
  /** When the e-mails have lost their point; the start of an upcoming booking when absent. */
  expiresAt?: Date;
};

/**
 * Queues the e-mail to the customer, the employee and the business about the booking, when the
 * site is live and they have an address; run in the transaction that changes the booking, and
 * wake the worker after it. An employee is not told about their own change. An e-mail that has
 * not gone out when the booking starts, or by `expiresAt`, is given up.
 */
export async function queueBookingMails(
  tx: DbOrTx,
  deps: Pick<ServiceDeps, "clock"> & { bookings: LinkSettings },
  site: Site,
  booking: Booking,
  customer: Customer,
  kinds: BookingMailKinds,
): Promise<void> {
  if (!isLive(site)) return;
  const facts = await mailFacts(tx, deps.bookings, site, booking, customer);
  const now = deps.clock.now();
  const expiresAt =
    kinds.expiresAt ?? (booking.startsAt.getTime() > now.getTime() ? booking.startsAt : undefined);
  const about = { siteId: site.id, bookingId: booking.id, ...(expiresAt && { expiresAt }) };
  const mails: NewMail[] = [];
  if (kinds.customer && customer.email)
    mails.push({
      ...about,
      audience: "customer",
      message: customerMail(kinds.customer, customer.email, facts),
    });
  if (kinds.employee && booking.employeeId) {
    const [employee] = await tx
      .select({ email: bookingEmployees.email })
      .from(bookingEmployees)
      .where(eq(bookingEmployees.id, booking.employeeId))
      .limit(1);
    const actorEmail = kinds.actor?.kind === "user" ? kinds.actor.email.toLowerCase() : null;
    if (employee?.email && employee.email !== actorEmail)
      mails.push({
        ...about,
        audience: "employee",
        message: staffMail(kinds.employee, employee.email, facts),
      });
  }
  if (kinds.business) {
    const address = (await readBookingSettings(tx, site.id)).notifyEmail ?? facts.business.email;
    if (address)
      mails.push({
        ...about,
        audience: "business",
        message: staffMail(kinds.business, address, facts),
      });
  }
  await queueMail(tx, mails, now);
}
