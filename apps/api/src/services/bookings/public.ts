import {
  and,
  bookingFeedback,
  bookings,
  count,
  customers,
  eq,
  gt,
  inArray,
  isLive,
  type Site,
  type SQL,
  sites,
  snapshots,
  sql,
} from "@forge/db";
import {
  type BookingProps,
  bookingInputs,
  daysBetween,
  emailAddressSchema,
  findBookingSection,
  hasControlCharacter,
  type OpeningHours,
  osloDateOf,
  pagePathSchema,
  type SiteDocument,
  sectionIdSchema,
  siteLanguages,
  siteLocales,
  translateDocument,
} from "@forge/schema";
import { z } from "zod";
import type { Actor } from "../../auth/principal";
import { AppError } from "../../errors";
import { recordAudit } from "../audit";
import { type DbOrTx, isUuid } from "../db";
import type { ServiceDeps } from "../deps";
import { allows } from "../entitlements";
import { hashIp } from "../forms/submissions";
import type { CaptchaVerifier } from "../forms/turnstile";
import { employeesFor, findService, insertBooking, queueBookingMails, slotsFor } from "./bookings";
import {
  type BookingSettingsView,
  busyStatuses,
  lockSiteBookings,
  readBookingSettings,
  tookPlace,
} from "./common";
import { customerForBooking } from "./customers";
import { bookingIdOfToken } from "./links";
import { loadSetup } from "./setup";
import type { DaySlots } from "./slots";

/**
 * Booking on a published site, as the renderer forwards it from the booking section:
 * what the section offers, its free times, booking, and seeing, cancelling or giving feedback
 * on a booking with the link from its e-mail. A site takes bookings once it is live, booking is
 * switched on and in its plan; the section must be in its published snapshot.
 */

/** The windows of the rate limits, counted on the database's clock like `created_at`. */
const IP_WINDOW_MS = 10 * 60_000;
const SITE_WINDOW_MS = 60 * 60_000;
const DAY_MS = 86_400_000;
/** Bookings of one visitor on a site per day. */
const MAX_PER_IP_AND_DAY = 20;
/** Website bookings one e-mail address may have ahead on a site. */
const MAX_UPCOMING_PER_EMAIL = 10;
const MAX_SLOT_DAYS = 14;

export type PublicBookingDeps = Pick<
  ServiceDeps,
  "db" | "clock" | "mail" | "bookings" | "plans"
> & {
  /** Key of the HMAC that turns a visitor's address into `ip_hash`: FORMS_IP_SALT. */
  ipSalt: string;
  /** Set when Turnstile is configured: every booking must carry a token it accepts. */
  captcha: CaptchaVerifier | null;
};

const website: Actor = { kind: "system", name: "website" };

const notFound = () =>
  new AppError("booking_not_found", "No such booking section on the published site");

const sectionRefSchema = z.object({
  siteId: z.string().max(64),
  snapshotId: z.string().max(64),
  sectionId: sectionIdSchema,
});

type SectionRef = z.infer<typeof sectionRefSchema>;

type OpenSection = {
  site: Site;
  document: SiteDocument;
  props: BookingProps;
  pagePath: string;
  settings: BookingSettingsView;
  open: boolean;
};

/** The booking section of the published snapshot, and whether its site takes bookings now. */
async function section(
  { db, plans }: Pick<ServiceDeps, "db" | "plans">,
  ref: SectionRef,
): Promise<OpenSection> {
  if (!isUuid(ref.siteId) || !isUuid(ref.snapshotId)) throw notFound();
  const [row] = await db
    .select({ site: sites, document: snapshots.document })
    .from(sites)
    .innerJoin(snapshots, eq(snapshots.id, sites.publishedSnapshotId))
    .where(and(eq(sites.id, ref.siteId), eq(sites.publishedSnapshotId, ref.snapshotId)))
    .limit(1);
  if (!row || row.site.status === "archived") throw notFound();
  const found = findBookingSection(row.document, ref.sectionId);
  if (!found) throw notFound();
  const settings = await readBookingSettings(db, row.site.id);
  return {
    site: row.site,
    document: row.document,
    props: found.props,
    pagePath: found.page.path,
    settings,
    open: isLive(row.site) && settings.enabled && allows(plans, row.site, "booking"),
  };
}

async function openSection(
  deps: Pick<ServiceDeps, "db" | "plans">,
  ref: SectionRef,
): Promise<OpenSection> {
  const found = await section(deps, ref);
  if (!found.open) throw notFound();
  return found;
}

export type PublicBookingInfo =
  | { open: false }
  | {
      open: true;
      services: {
        id: string;
        name: string;
        description: string | null;
        durationMinutes: number;
        arrivalWindow: boolean;
        confirmation: "manual" | "automatic";
        price: string | null;
      }[];
      employees: { id: string; name: string; title: string | null; serviceIds: string[] }[];
      horizonDays: number;
    };

/** What visitors can book: the active services some active employee does, and those employees. */
export async function publicBookingInfo(
  deps: Pick<ServiceDeps, "db" | "plans">,
  rawRef: SectionRef,
): Promise<PublicBookingInfo> {
  const ref = sectionRefSchema.parse(rawRef);
  const found = await section(deps, ref);
  if (!found.open) return { open: false };
  return offer(deps.db, found.site, found.settings);
}

async function offer(
  db: ServiceDeps["db"],
  site: Site,
  settings: BookingSettingsView,
): Promise<PublicBookingInfo> {
  const setup = await loadSetup(db, site.id);
  const services = setup.services.filter((s) => s.active);
  const employees = setup.employees
    .filter((e) => e.active)
    .map((e) => ({
      id: e.id,
      name: e.name,
      title: e.title,
      serviceIds: e.serviceIds.filter((id) => services.some((s) => s.id === id)),
    }));
  return {
    open: true,
    services: services
      .filter((s) => employees.some((e) => e.serviceIds.includes(s.id)))
      .map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        durationMinutes: s.durationMinutes,
        arrivalWindow: s.arrivalWindowCapacity !== null,
        confirmation: s.confirmation,
        price: s.price,
      })),
    employees: employees.filter((e) => e.serviceIds.length > 0),
    horizonDays: settings.horizonDays,
  };
}

const websiteRules = (settings: BookingSettingsView) => ({
  intervalMinutes: settings.slotIntervalMinutes,
  minNoticeMinutes: settings.minNoticeMinutes,
  horizonDays: settings.horizonDays,
});

const slotQuery = {
  serviceId: z.string().max(64),
  employeeId: z.string().max(64).optional(),
  from: z.iso.date(),
  to: z.iso.date(),
};

const withinSlotRange = (q: { from: string; to: string }) =>
  q.from <= q.to && daysBetween(q.from, q.to) < MAX_SLOT_DAYS;
const slotRangeIssue = {
  message: `From must not be after to, and at most ${MAX_SLOT_DAYS} days apart`,
  path: ["to"],
};

export const publicSlotsInputSchema = sectionRefSchema
  .extend(slotQuery)
  .refine(withinSlotRange, slotRangeIssue);

export type PublicSlotsInput = z.input<typeof publicSlotsInputSchema>;

async function freeSlots(
  deps: Pick<ServiceDeps, "db" | "clock">,
  site: Site,
  settings: BookingSettingsView,
  q: { serviceId: string; employeeId?: string | undefined; from: string; to: string },
  openingHours?: OpeningHours | null,
): Promise<{ days: DaySlots[] }> {
  const service = await findService(deps.db, site.id, q.serviceId, true);
  const employees = await employeesFor(deps.db, site.id, service.id, q.employeeId);
  const days = await slotsFor(
    deps.db,
    site,
    settings,
    service,
    employees,
    { from: q.from, to: q.to },
    websiteRules(settings),
    deps.clock.now(),
    openingHours === undefined ? {} : { openingHours },
  );
  return { days };
}

/** The free times visitors can book, with the site's notice and horizon. */
export async function publicSlots(
  deps: Pick<ServiceDeps, "db" | "clock" | "plans">,
  input: PublicSlotsInput,
): Promise<{ days: DaySlots[] }> {
  const q = publicSlotsInputSchema.parse(input);
  const found = await openSection(deps, q);
  return freeSlots(deps, found.site, found.settings, q);
}

const draftRefSchema = z.object({ siteId: z.string().max(64) });

export const draftSlotsInputSchema = draftRefSchema
  .extend(slotQuery)
  .refine(withinSlotRange, slotRangeIssue);

export type DraftSlotsInput = z.input<typeof draftSlotsInputSchema>;

/**
 * The site of a draft preview, whose booking sections show what visitors will be offered
 * before the site is live and booking is switched on. The renderer has checked the
 * preview token and that the draft holds the section; a draft never books.
 */
async function draftSite(db: ServiceDeps["db"], siteId: string) {
  if (!isUuid(siteId)) throw notFound();
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId)).limit(1);
  if (!site || site.status === "archived") throw notFound();
  return { site, settings: await readBookingSettings(db, site.id) };
}

/** What a draft's booking sections offer, whether or not the site takes bookings yet. */
export async function draftBookingInfo(
  deps: Pick<ServiceDeps, "db">,
  rawRef: { siteId: string },
): Promise<PublicBookingInfo> {
  const { site, settings } = await draftSite(deps.db, draftRefSchema.parse(rawRef).siteId);
  return offer(deps.db, site, settings);
}

/** The free times of a draft's booking sections, with the draft's opening hours. */
export async function draftSlots(
  deps: Pick<ServiceDeps, "db" | "clock">,
  input: DraftSlotsInput,
): Promise<{ days: DaySlots[] }> {
  const q = draftSlotsInputSchema.parse(input);
  const { site, settings } = await draftSite(deps.db, q.siteId);
  return freeSlots(deps, site, settings, q, site.settings.business?.openingHours ?? null);
}

export const publicBookingInputSchema = sectionRefSchema.extend({
  pagePath: pagePathSchema,
  fields: z
    .record(z.string().max(64), z.string().max(5_000))
    .refine((fields) => Object.keys(fields).length <= 30, "At most 30 fields"),
  /** The further language of the page the visitor booked on; absent for the main language. */
  locale: z.enum(siteLocales).optional(),
  ip: z.string().max(64).optional(),
  /** The hostname the visitor posted to, which a Turnstile token must have been solved on. */
  hostname: z.string().max(253).optional(),
  turnstileToken: z.string().max(2_048).optional(),
});

export type PublicBookingInput = z.input<typeof publicBookingInputSchema>;

type FieldIssue = { field: string; reason: "required" | "too_long" | "invalid" };

const consentValues = new Set(["yes", "on", "true", "1"]);
const isoInstant = z.iso.datetime({ offset: true });

/** The visitor's details and choice, checked against the section's inputs. */
function parseBookingFields(props: BookingProps, fields: Record<string, string>) {
  const issues: FieldIssue[] = [];
  const value = (name: string) => fields[name]?.trim() ?? "";
  const modes = {
    name: "required",
    email: "required",
    phone: props.phoneInput,
    address: props.addressInput,
    comment: props.commentInput,
  } as const;
  const data: Partial<Record<keyof typeof bookingInputs, string>> = {};
  for (const name of Object.keys(bookingInputs) as (keyof typeof bookingInputs)[]) {
    if (modes[name] === "hidden") continue;
    const text = value(name);
    if (!text) {
      if (modes[name] === "required") issues.push({ field: name, reason: "required" });
      continue;
    }
    if (text.length > bookingInputs[name].maxLength)
      issues.push({ field: name, reason: "too_long" });
    else if (hasControlCharacter(text)) issues.push({ field: name, reason: "invalid" });
    else data[name] = text;
  }
  if (data.email && !emailAddressSchema.safeParse(data.email).success)
    issues.push({ field: "email", reason: "invalid" });
  if (props.consentText && !consentValues.has(value("consent").toLowerCase()))
    issues.push({ field: "consent", reason: "required" });
  const serviceId = value("serviceId");
  if (!isUuid(serviceId)) issues.push({ field: "serviceId", reason: "invalid" });
  const employeeId = value("employeeId");
  if (employeeId && !isUuid(employeeId)) issues.push({ field: "employeeId", reason: "invalid" });
  const startsAt = value("startsAt");
  if (!isoInstant.safeParse(startsAt).success)
    issues.push({ field: "startsAt", reason: "invalid" });
  const submissionId = value("submissionId");
  if (submissionId && !isUuid(submissionId))
    issues.push({ field: "submissionId", reason: "invalid" });
  return {
    issues,
    submissionId: submissionId || undefined,
    choice: { serviceId, employeeId: employeeId || undefined, startsAt: new Date(startsAt) },
    contact: { name: data.name ?? "", email: data.email ?? null, phone: data.phone ?? null },
    address: data.address ?? null,
    comment: data.comment ?? null,
    consent: props.consentText || null,
  };
}

/** What the visitor gave, when the customer's record has something else. */
const unlessSame = (given: string | null, recorded: string | null) =>
  given && given.toLowerCase() !== recorded?.toLowerCase() ? given : null;

export type PublicBookingResult = {
  status: "requested" | "confirmed";
  startsAt: string;
  endsAt: string;
  arrivalWindow: boolean;
  serviceName: string;
  employeeName: string;
};

/** The website bookings of the address that hold a time from `now` on. */
async function upcomingOf(tx: DbOrTx, siteId: string, email: string | null, now: Date) {
  if (!email) return 0;
  const [row] = await tx
    .select({ n: count() })
    .from(bookings)
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .where(
      and(
        eq(bookings.siteId, siteId),
        eq(bookings.source, "website"),
        inArray(bookings.status, [...busyStatuses]),
        gt(bookings.startsAt, now),
        eq(customers.email, email.toLowerCase()),
      ),
    );
  return row?.n ?? 0;
}

/**
 * Books a visitor at a free time the section offers: with the employee they chose, or the
 * first free one. A service set to wait for approval is booked as `requested`. Refuses with
 * `booking_not_found` (404), `invalid_submission` (422), `captcha_failed` (400),
 * `rate_limited` (429) and `slot_taken` (409). The e-mail to the customer, the employee and
 * the business is stored with it.
 */
export async function createPublicBooking(
  deps: PublicBookingDeps,
  rawInput: PublicBookingInput,
): Promise<PublicBookingResult> {
  const input = publicBookingInputSchema.parse(rawInput);
  const found = await openSection(deps, input);
  if (found.pagePath !== input.pagePath) throw notFound();
  const { locale } = input;
  if (locale && !siteLanguages(found.document, "published").includes(locale)) throw notFound();
  // The consent the visitor accepted is in the page's language.
  const shown = locale
    ? findBookingSection(translateDocument(found.document, locale), input.sectionId)
    : found;
  if (!shown) throw notFound();
  const { issues, choice, contact, address, comment, consent, submissionId } = parseBookingFields(
    shown.props,
    input.fields,
  );
  if (issues.length > 0)
    throw new AppError("invalid_submission", "The booking is not filled in correctly", { issues });
  if (deps.captcha) {
    const accepted =
      input.turnstileToken !== undefined &&
      (await deps.captcha.verify(input.turnstileToken, {
        ip: input.ip,
        hostname: input.hostname,
      }));
    if (!accepted) throw new AppError("captcha_failed", "The captcha was not solved");
  }
  const ipHash = hashIp(input.ip, deps.ipSalt);
  const { site } = found;
  const booking = await deps.db.transaction(async (tx) => {
    await lockSiteBookings(tx, site.id);
    const settings = await readBookingSettings(tx, site.id);
    if (!settings.enabled) throw notFound();
    // The browser sends a request again when its answer was lost.
    if (submissionId) {
      const [saved] = await tx
        .select({ booking: bookings, email: customers.email })
        .from(bookings)
        .innerJoin(customers, eq(customers.id, bookings.customerId))
        .where(and(eq(bookings.siteId, site.id), eq(bookings.submissionId, submissionId)));
      if (saved) {
        const prior = saved.booking;
        if (
          saved.email !== contact.email?.toLowerCase() ||
          prior.serviceId !== choice.serviceId ||
          (choice.employeeId && prior.employeeId !== choice.employeeId) ||
          prior.startsAt.getTime() !== choice.startsAt.getTime() ||
          prior.address !== address ||
          prior.comment !== comment ||
          (prior.status !== "requested" && prior.status !== "confirmed")
        )
          throw new AppError("slot_taken", "This submission is no longer available");
        return prior;
      }
    }
    const recent = (since: number, ...conditions: SQL[]) =>
      tx
        .select({ n: count() })
        .from(bookings)
        .where(
          and(
            eq(bookings.siteId, site.id),
            eq(bookings.source, "website"),
            sql`${bookings.createdAt} > now() - make_interval(secs => ${since / 1000})`,
            ...conditions,
          ),
        )
        .then(([result]) => result?.n ?? 0);
    const { perIp, perSite } = deps.bookings.rateLimits;
    if (
      (await recent(IP_WINDOW_MS, eq(bookings.ipHash, ipHash))) >= perIp ||
      (await recent(DAY_MS, eq(bookings.ipHash, ipHash))) >= MAX_PER_IP_AND_DAY ||
      (await recent(SITE_WINDOW_MS)) >= perSite ||
      (await upcomingOf(tx, site.id, contact.email, deps.clock.now())) >= MAX_UPCOMING_PER_EMAIL
    )
      throw new AppError("rate_limited", "Too many bookings; try again later");
    const service = await findService(tx, site.id, choice.serviceId, true);
    const windowMinutes =
      service.arrivalWindowCapacity === null ? "" : String(service.durationMinutes);
    if ((input.fields.windowMinutes ?? "") !== windowMinutes)
      throw new AppError("slot_taken", "The arrival window has changed");
    const employees = await employeesFor(tx, site.id, service.id, choice.employeeId);
    const day = osloDateOf(choice.startsAt);
    const [offered] = await slotsFor(
      tx,
      site,
      settings,
      service,
      employees,
      { from: day, to: day },
      websiteRules(settings),
      deps.clock.now(),
    );
    const slot = offered?.slots.find((s) => s.startsAt === choice.startsAt.toISOString());
    const employee = employees.find((e) => slot?.employeeIds.includes(e.id));
    if (!employee) throw new AppError("slot_taken", "The time is no longer free");
    const customer = await customerForBooking(tx, site.id, contact, "visitor");
    const booking = await insertBooking(tx, site.id, {
      service,
      employee,
      startsAt: choice.startsAt,
      customer,
      status: service.confirmation === "manual" ? "requested" : "confirmed",
      source: "website",
      address,
      comment,
      createdBy: "system:website",
      website: {
        pagePath: found.pagePath,
        submissionId: submissionId ?? null,
        ipHash,
        givenName: unlessSame(contact.name, customer.name),
        givenPhone: unlessSame(contact.phone, customer.phone),
        consent,
      },
    });
    await recordAudit(tx, {
      actor: website,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking.create",
      details: { bookingId: booking.id, customerId: customer.id },
    });
    await queueBookingMails(tx, deps, site, booking, customer, {
      customer: booking.status === "requested" ? "requested" : "confirmed",
      employee: "new",
      business: "new",
    });
    return booking;
  });
  deps.mail.wake();
  return {
    status: booking.status === "requested" ? "requested" : "confirmed",
    startsAt: booking.startsAt.toISOString(),
    endsAt: booking.endsAt.toISOString(),
    arrivalWindow: booking.arrivalWindow,
    serviceName: booking.serviceName,
    employeeName: booking.employeeName,
  };
}

export const manageInputSchema = z.strictObject({
  siteId: z.string().max(64),
  token: z.string().max(200),
});

export type ManageInput = z.input<typeof manageInputSchema>;

export type ManagedBooking = {
  status: "requested" | "confirmed" | "declined" | "cancelled" | "completed" | "no_show";
  startsAt: string;
  endsAt: string;
  arrivalWindow: boolean;
  serviceName: string;
  employeeName: string;
  /** Whether the customer may still cancel it with the link. */
  canCancel: boolean;
  /** `open` while the customer is asked for feedback, `given` once they have answered. */
  feedback: "open" | "given" | null;
};

const linkNotFound = () => new AppError("not_found", "The link names no booking of this site");

async function bookingOfLink(deps: Pick<ServiceDeps, "db" | "bookings">, input: ManageInput) {
  const data = manageInputSchema.parse(input);
  const bookingId = bookingIdOfToken(deps.bookings.linkSecret, data.token);
  if (!bookingId || !isUuid(data.siteId)) throw linkNotFound();
  const [row] = await deps.db
    .select({ booking: bookings, customer: customers, site: sites })
    .from(bookings)
    .innerJoin(customers, eq(customers.id, bookings.customerId))
    .innerJoin(sites, eq(sites.id, bookings.siteId))
    .where(and(eq(bookings.id, bookingId), eq(bookings.siteId, data.siteId)))
    .limit(1);
  if (!row) throw linkNotFound();
  return row;
}

/** Whether the customer has been asked about the booking and may answer. */
const asksFeedback = (
  booking: typeof bookings.$inferSelect,
  settings: BookingSettingsView,
  now: Date,
): boolean =>
  settings.feedbackEnabled &&
  booking.askFeedback &&
  booking.feedbackSentAt !== null &&
  tookPlace(booking, now);

function managed(
  booking: typeof bookings.$inferSelect,
  settings: BookingSettingsView,
  now: Date,
  feedbackGiven = false,
): ManagedBooking {
  const deadline = booking.startsAt.getTime() - settings.cancelNoticeHours * 3_600_000;
  return {
    status: booking.status,
    startsAt: booking.startsAt.toISOString(),
    endsAt: booking.endsAt.toISOString(),
    arrivalWindow: booking.arrivalWindow,
    serviceName: booking.serviceName,
    employeeName: booking.employeeName,
    canCancel:
      (busyStatuses as readonly string[]).includes(booking.status) && now.getTime() <= deadline,
    feedback: feedbackGiven ? "given" : asksFeedback(booking, settings, now) ? "open" : null,
  };
}

/** The booking a link names, whether its customer may still cancel it, and whether they are asked for feedback. */
export async function manageBooking(
  deps: Pick<ServiceDeps, "db" | "clock" | "bookings">,
  input: ManageInput,
): Promise<ManagedBooking> {
  const { booking } = await bookingOfLink(deps, input);
  const settings = await readBookingSettings(deps.db, booking.siteId);
  const given = await deps.db
    .select({ id: bookingFeedback.id })
    .from(bookingFeedback)
    .where(eq(bookingFeedback.bookingId, booking.id));
  return managed(booking, settings, deps.clock.now(), given.length > 0);
}

const visitorText = (maxLength: number) =>
  z
    .string()
    .trim()
    .max(maxLength)
    .refine((text) => !hasControlCharacter(text), "Control characters are not allowed");

export const giveFeedbackInputSchema = manageInputSchema.extend({
  rating: z.number().int().min(1).max(5),
  comment: visitorText(1000).optional(),
  /** The name the website shows with the comment. */
  displayName: visitorText(80).optional(),
  /** Whether the customer lets the website show the comment. */
  publish: z.boolean().optional(),
});

export type GiveFeedbackInput = z.input<typeof giveFeedbackInputSchema>;

/**
 * Stores what the customer a link belongs to thought of the booking, once. A comment they let
 * the website show waits for staff, or is published at once on a site that does so; anything
 * else stays private. Refuses with `409 conflict` and `details.reason` `feedback_given` when
 * they have answered, and `feedback_closed` when they are not asked.
 */
export async function giveFeedback(
  deps: Pick<ServiceDeps, "db" | "clock" | "bookings">,
  input: GiveFeedbackInput,
): Promise<ManagedBooking> {
  const { siteId, token, rating, ...data } = giveFeedbackInputSchema.parse(input);
  const { site, booking: named } = await bookingOfLink(deps, { siteId, token });
  const now = deps.clock.now();
  return deps.db.transaction(async (tx) => {
    const [booking] = await tx
      .select()
      .from(bookings)
      .where(eq(bookings.id, named.id))
      .for("update");
    if (!booking) throw linkNotFound();
    const [given] = await tx
      .select({ id: bookingFeedback.id })
      .from(bookingFeedback)
      .where(eq(bookingFeedback.bookingId, booking.id));
    if (given)
      throw new AppError("conflict", "Feedback on the booking has been given", {
        reason: "feedback_given",
      });
    const settings = await readBookingSettings(tx, site.id);
    if (!asksFeedback(booking, settings, now))
      throw new AppError("conflict", "The booking takes no feedback", {
        reason: "feedback_closed",
      });
    const comment = data.comment || null;
    const mayShow = comment !== null && data.publish === true;
    const [row] = await tx
      .insert(bookingFeedback)
      .values({
        siteId: site.id,
        bookingId: booking.id,
        rating,
        comment,
        displayName: (mayShow && data.displayName?.replace(/\s+/g, " ")) || null,
        status: !mayShow ? "private" : settings.feedbackAutoPublish ? "published" : "pending",
        createdAt: now,
      })
      .returning();
    if (!row) throw new Error("Insert returned no row");
    await recordAudit(tx, {
      actor: website,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking_feedback.create",
      details: { feedbackId: row.id, bookingId: booking.id, status: row.status },
    });
    return managed(booking, settings, now, true);
  });
}

/** Stops asking the customer a link belongs to for feedback, on this and every later booking. */
export async function stopFeedback(
  deps: Pick<ServiceDeps, "db" | "bookings">,
  input: ManageInput,
): Promise<{ stopped: true }> {
  const { site, customer } = await bookingOfLink(deps, input);
  if (!customer.feedbackOptOut)
    await deps.db.transaction(async (tx) => {
      await tx.update(customers).set({ feedbackOptOut: true }).where(eq(customers.id, customer.id));
      await recordAudit(tx, {
        actor: website,
        workspaceId: site.workspaceId,
        siteId: site.id,
        action: "customer.feedback_opt_out",
        details: { customerId: customer.id },
      });
    });
  return { stopped: true };
}

/**
 * Cancels the booking a link names, until `cancelNoticeHours` before it starts; later it
 * answers `409 conflict` with `details.reason` `too_late`, and for a booking that no longer
 * holds its time with `status`.
 */
export async function cancelBookingByLink(
  deps: Pick<ServiceDeps, "db" | "clock" | "mail" | "bookings">,
  input: ManageInput,
): Promise<ManagedBooking> {
  const { site, customer, booking: before } = await bookingOfLink(deps, input);
  const { booking, settings } = await deps.db.transaction(async (tx) => {
    await lockSiteBookings(tx, site.id);
    const settings = await readBookingSettings(tx, site.id);
    const [current] = await tx
      .select()
      .from(bookings)
      .where(eq(bookings.id, before.id))
      .for("update");
    if (!current) throw linkNotFound();
    if (!(busyStatuses as readonly string[]).includes(current.status))
      throw new AppError("conflict", `The booking is ${current.status}`, { reason: "status" });
    if (!managed(current, settings, deps.clock.now()).canCancel)
      throw new AppError("conflict", "The booking can no longer be cancelled with the link", {
        reason: "too_late",
      });
    const [row] = await tx
      .update(bookings)
      .set({ status: "cancelled" })
      .where(eq(bookings.id, current.id))
      .returning();
    if (!row) throw linkNotFound();
    await recordAudit(tx, {
      actor: website,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "booking.update_status",
      details: { bookingId: row.id, from: current.status, to: "cancelled", byCustomer: true },
    });
    await queueBookingMails(tx, deps, site, row, customer, {
      customer: "cancelled",
      employee: "cancelled",
      business: "cancelled",
    });
    return { booking: row, settings };
  });
  deps.mail.wake();
  return managed(booking, settings, deps.clock.now());
}
