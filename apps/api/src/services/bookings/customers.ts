import {
  and,
  asc,
  type Booking,
  bookings,
  type Customer,
  type CustomerNote,
  count,
  customerNotes,
  customers,
  desc,
  eq,
  formSubmissions,
  gt,
  inArray,
  isNotNull,
  lte,
  max,
  or,
  type SQL,
  sql,
  users,
} from "@forge/db";
import { osloDateOf, osloInstant } from "@forge/schema";
import { z } from "zod";
import { authorizeSite, siteActionsOf } from "../../auth/authorize";
import { actorLabel, type Principal } from "../../auth/principal";
import { AppError } from "../../errors";
import { recordAudit } from "../audit";
import { hasChange, noChange } from "../changes";
import { type DbOrTx, isUuid, pgErrorCode, UNIQUE_VIOLATION } from "../db";
import type { ServiceDeps } from "../deps";
import { type BookingStatus, type BookingView, bookingViews, busyStatuses } from "./common";

/**
 * The customer register of a site: who booked, what staff noted about them, and what they
 * wrote with the contact form from the same address. People and keys with `bookings`
 * read and change it.
 */

/** The day staff mean to get back to a customer, and about what. */
export type FollowUp = { date: string; note: string | null };

export type CustomerView = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  tags: string[];
  /** Free key/value details, by key. */
  fields: Record<string, string>;
  followUp: FollowUp | null;
  createdAt: string;
  updatedAt: string;
};

/** What the list of customers shows of a booking. */
export type CustomerBooking = {
  id: string;
  status: BookingStatus;
  startsAt: string;
  endsAt: string;
  arrivalWindow: boolean;
  serviceName: string;
};

export type CustomerSummary = CustomerView & {
  bookings: number;
  lastBookingAt: string | null;
  /** The earliest booking requested or confirmed that has not ended. */
  nextBooking: CustomerBooking | null;
  /** The latest booking that has started, whatever became of it. */
  lastBooking: CustomerBooking | null;
};

export type NoteView = {
  id: string;
  body: string;
  author: { id: string; name: string };
  createdAt: string;
  updatedAt: string;
};

export type TimelineEntry =
  | { kind: "booking"; at: string; booking: BookingView }
  | { kind: "note"; at: string; note: NoteView }
  | {
      kind: "message";
      at: string;
      message: { id: string; pagePath: string; status: string; excerpt: string };
    };

function customerView(row: Customer): CustomerView {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    tags: row.tags,
    fields: Object.fromEntries(Object.entries(row.fields).sort(([a], [b]) => byText(a, b))),
    followUp: row.followUpOn === null ? null : { date: row.followUpOn, note: row.followUpNote },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function noteView(row: CustomerNote): NoteView {
  return {
    id: row.id,
    body: row.body,
    author: { id: row.authorId, name: row.authorName },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const customerNotFound = () => new AppError("not_found", "Customer not found");
const noteNotFound = () => new AppError("not_found", "Note not found");

/** Tags without repeats, ignoring case: the first spelling stays. */
const tagsSchema = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .transform((tags) => {
    const seen = new Set<string>();
    return tags.filter((tag) => {
      const key = tag.toLocaleLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

const MAX_FIELDS = 30;
const FIELD_KEY_LENGTH = 40;
const FIELD_VALUE_LENGTH = 200;

/** Ignoring case first, so `plan` and `Plan` sit together. */
function byText(a: string, b: string): number {
  const lower = a.toLocaleLowerCase().localeCompare(b.toLocaleLowerCase());
  return lower || (a < b ? -1 : a > b ? 1 : 0);
}

/** Free key/value details with trimmed keys and values, no two keys differing only by case. */
const fieldsSchema = z.record(z.string(), z.string()).transform((input, ctx) => {
  const entries: [string, string][] = [];
  const seen = new Set<string>();
  for (const [rawKey, rawValue] of Object.entries(input)) {
    const key = rawKey.trim();
    const value = rawValue.trim();
    const issue = (message: string) => ctx.addIssue({ code: "custom", path: [rawKey], message });
    if (!key || key.length > FIELD_KEY_LENGTH)
      issue(`A key has 1 to ${FIELD_KEY_LENGTH} characters`);
    else if (!value || value.length > FIELD_VALUE_LENGTH)
      issue(`A value has 1 to ${FIELD_VALUE_LENGTH} characters`);
    else if (seen.has(key.toLocaleLowerCase())) issue("Another key differs only by case");
    else {
      seen.add(key.toLocaleLowerCase());
      entries.push([key, value]);
    }
  }
  if (seen.size > MAX_FIELDS)
    ctx.addIssue({ code: "custom", path: [], message: `At most ${MAX_FIELDS} fields` });
  return Object.fromEntries(entries);
});

const followUpSchema = z.strictObject({
  date: z.iso
    .date()
    .refine(
      (date) => date >= "2000-01-01" && date <= "2099-12-31",
      "Expected a year from 2000 to 2099",
    ),
  note: z.string().trim().min(1).max(200).nullable().optional(),
});

const contactFields = {
  name: z.string().trim().min(1).max(200),
  email: z.email().max(320).nullable().optional(),
  phone: z.string().trim().max(50).nullable().optional(),
};

export const customerInputSchema = z.strictObject({
  ...contactFields,
  tags: tagsSchema.optional(),
  /** Replaces every field of the customer. */
  fields: fieldsSchema.optional(),
  /** Replaces the customer's follow-up; null when it is done. */
  followUp: followUpSchema.nullable().optional(),
});

export type CustomerInput = z.input<typeof customerInputSchema>;

/** The columns of a follow-up sent; none when it was not. */
const followUpColumns = (followUp: z.infer<typeof customerInputSchema>["followUp"]) =>
  followUp === undefined
    ? {}
    : { followUpOn: followUp?.date ?? null, followUpNote: followUp?.note ?? null };

export type ContactDetails = { name: string; email?: string | null; phone?: string | null };

const emailTaken = (customerId?: string) =>
  new AppError("conflict", "Another customer has this e-mail address", {
    reason: "email_taken",
    ...(customerId && { customerId }),
  });

/**
 * The customer a booking with these details belongs to: the one with the same e-mail
 * address, or a new one. Staff fill in the phone of a customer without one; a visitor, whose
 * address nobody has checked, changes nothing. Run under the site's booking lock, so two
 * bookings of a new address make one customer.
 */
export async function customerForBooking(
  tx: DbOrTx,
  siteId: string,
  details: ContactDetails,
  by: "staff" | "visitor",
): Promise<Customer> {
  const email = details.email?.toLowerCase() || null;
  const phone = details.phone?.trim() || null;
  if (email) {
    const [existing] = await tx
      .select()
      .from(customers)
      .where(and(eq(customers.siteId, siteId), eq(customers.email, email)))
      .for("update");
    if (existing) {
      if (by === "visitor" || existing.phone || !phone) return existing;
      const [updated] = await tx
        .update(customers)
        .set({ phone })
        .where(eq(customers.id, existing.id))
        .returning();
      return updated ?? existing;
    }
  }
  const [row] = await tx
    .insert(customers)
    .values({ siteId, name: details.name.trim(), email, phone })
    .returning();
  if (!row) throw new Error("Insert returned no row");
  return row;
}

const customerFilterFields = {
  q: z.string().trim().max(200).optional(),
  tag: z.string().trim().max(40).optional(),
  /** Customers holding this key; with `fieldValue`, holding it with that value. */
  field: z.string().trim().min(1).max(FIELD_KEY_LENGTH).optional(),
  fieldValue: z.string().trim().min(1).max(FIELD_VALUE_LENGTH).optional(),
  /** Customers to follow up: `due` today or earlier, or on any day. */
  followUp: z.enum(["due", "any"]).optional(),
  /**
   * Customers who have booked, but nothing that starts on this day (in Norwegian time) or
   * later. Declined and cancelled bookings do not count.
   */
  noBookingSince: z.iso.date().optional(),
};

const hasFieldOfValue = (query: { field?: string; fieldValue?: string }) =>
  query.fieldValue === undefined || query.field !== undefined;
const fieldMissing = { path: ["fieldValue"], message: "fieldValue needs field" };

/** Which customers a list or an export holds. */
export const customerFilterSchema = z
  .strictObject(customerFilterFields)
  .refine(hasFieldOfValue, fieldMissing);

export type CustomerFilter = z.output<typeof customerFilterSchema>;

export const listCustomersQuerySchema = z
  .strictObject({
    ...customerFilterFields,
    /** Customers to follow up come by the day of it before either. */
    order: z.enum(["name", "booking"]).default("name"),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .refine(hasFieldOfValue, fieldMissing);

export type ListCustomersQuery = z.input<typeof listCustomersQuerySchema>;

const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

function customerFilter(siteId: string, query: CustomerFilter, now: Date): SQL | undefined {
  const pattern = query.q ? likePattern(query.q) : null;
  return and(
    eq(customers.siteId, siteId),
    pattern
      ? or(
          sql`${customers.name} ilike ${pattern}`,
          sql`${customers.email} ilike ${pattern}`,
          sql`${customers.phone} ilike ${pattern}`,
          sql`exists (select 1 from jsonb_each_text(${customers.fields}) as f where f.value ilike ${pattern})`,
        )
      : undefined,
    query.tag ? sql`${query.tag} = any(${customers.tags})` : undefined,
    query.field === undefined
      ? undefined
      : query.fieldValue === undefined
        ? sql`${customers.fields} ? ${query.field}`
        : sql`${customers.fields} ->> ${query.field} = ${query.fieldValue}`,
    query.followUp === "any" ? isNotNull(customers.followUpOn) : undefined,
    query.followUp === "due" ? lte(customers.followUpOn, osloDateOf(now)) : undefined,
    // Without a booking that counts the latest is null, which is not before any day.
    query.noBookingSince
      ? sql`(select max(${bookings.startsAt}) from ${bookings}
          where ${bookings.customerId} = ${customers.id}
            and ${bookings.status} not in ('declined', 'cancelled'))
          < ${osloInstant(query.noBookingSince, 0).toISOString()}::timestamptz`
      : undefined,
  );
}

const customerBookingColumns = {
  id: bookings.id,
  status: bookings.status,
  startsAt: bookings.startsAt,
  endsAt: bookings.endsAt,
  arrivalWindow: bookings.arrivalWindow,
  serviceName: bookings.serviceName,
};

const customerBooking = (
  row: Pick<Booking, keyof typeof customerBookingColumns> | null,
): CustomerBooking | null =>
  row && { ...row, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString() };

/**
 * Customers with how many bookings each has, their next one and their last one. By name, or
 * with `order: "booking"` those with the soonest next booking first, then the others by their
 * last one, latest first. Customers to follow up come by the day of it before either.
 */
export async function listCustomers(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
  siteId: string,
  query: ListCustomersQuery,
): Promise<{ items: CustomerSummary[]; total: number }> {
  const { limit, offset, order, ...filter } = listCustomersQuerySchema.parse(query);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  const now = deps.clock.now();
  const where = customerFilter(site.id, filter, now);
  const ofCustomer = eq(bookings.customerId, customers.id);
  const all = deps.db
    .select({ n: count().as("n"), lastAt: max(bookings.startsAt).as("last_at") })
    .from(bookings)
    .where(ofCustomer)
    .as("all_bookings");
  const next = deps.db
    .select(customerBookingColumns)
    .from(bookings)
    .where(and(ofCustomer, inArray(bookings.status, [...busyStatuses]), gt(bookings.endsAt, now)))
    .orderBy(asc(bookings.startsAt), asc(bookings.id))
    .limit(1)
    .as("next_booking");
  const last = deps.db
    .select(customerBookingColumns)
    .from(bookings)
    .where(and(ofCustomer, lte(bookings.startsAt, now)))
    .orderBy(desc(bookings.startsAt), desc(bookings.id))
    .limit(1)
    .as("last_booking");
  const rows = await deps.db
    .select({
      customer: customers,
      bookings: all.n,
      lastBookingAt: all.lastAt,
      nextBooking: {
        id: next.id,
        status: next.status,
        startsAt: next.startsAt,
        endsAt: next.endsAt,
        arrivalWindow: next.arrivalWindow,
        serviceName: next.serviceName,
      },
      lastBooking: {
        id: last.id,
        status: last.status,
        startsAt: last.startsAt,
        endsAt: last.endsAt,
        arrivalWindow: last.arrivalWindow,
        serviceName: last.serviceName,
      },
    })
    .from(customers)
    .innerJoinLateral(all, sql`true`)
    .leftJoinLateral(next, sql`true`)
    .leftJoinLateral(last, sql`true`)
    .where(where)
    .orderBy(
      ...(filter.followUp ? [asc(customers.followUpOn)] : []),
      ...(order === "booking"
        ? [sql`${next.startsAt} asc nulls last`, sql`${last.startsAt} desc nulls last`]
        : []),
      asc(sql`lower(${customers.name})`),
      asc(customers.id),
    )
    .limit(limit)
    .offset(offset);
  const [total] = await deps.db.select({ n: count() }).from(customers).where(where);
  return {
    items: rows.map((r) => ({
      ...customerView(r.customer),
      bookings: r.bookings,
      lastBookingAt: r.lastBookingAt?.toISOString() ?? null,
      nextBooking: customerBooking(r.nextBooking),
      lastBooking: customerBooking(r.lastBooking),
    })),
    total: total?.n ?? 0,
  };
}

export type CustomerTag = { tag: string; customers: number };

/** The site's tags with how many customers hold each, most used first. */
export async function listCustomerTags(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
): Promise<CustomerTag[]> {
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  const tagged = deps.db
    .select({ tag: sql<string>`unnest(${customers.tags})`.as("tag") })
    .from(customers)
    .where(eq(customers.siteId, site.id))
    .as("tagged");
  return deps.db
    .select({ tag: tagged.tag, customers: count() })
    .from(tagged)
    .groupBy(tagged.tag)
    .orderBy(desc(count()), asc(sql`lower(${tagged.tag})`), asc(tagged.tag));
}

/** The most values listed per key. */
const FIELD_VALUES_LISTED = 50;

export type CustomerFieldUse = {
  key: string;
  customers: number;
  values: { value: string; customers: number }[];
};

/**
 * The keys of the site's customers with how many hold each, most used first, and per key
 * its most used values with how many customers hold each.
 */
export async function listCustomerFields(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
): Promise<CustomerFieldUse[]> {
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  const rows = await deps.db.execute<{ key: string; value: string; n: number; total: number }>(sql`
    select key, value, n, total from (
      select f.key, f.value, count(*)::int as n,
        (sum(count(*)) over (partition by f.key))::int as total,
        row_number() over (partition by f.key order by count(*) desc, lower(f.value), f.value) as value_rank
      from ${customers} cross join lateral jsonb_each_text(${customers.fields}) as f
      where ${customers.siteId} = ${site.id}
      group by f.key, f.value
    ) as used
    where value_rank <= ${FIELD_VALUES_LISTED}
    order by n desc, lower(value), value`);
  const byKey = new Map<string, CustomerFieldUse>();
  for (const row of rows) {
    let use = byKey.get(row.key);
    if (!use) {
      use = { key: row.key, customers: row.total, values: [] };
      byKey.set(row.key, use);
    }
    use.values.push({ value: row.value, customers: row.n });
  }
  return [...byKey.values()].sort((a, b) => b.customers - a.customers || byText(a.key, b.key));
}

async function findCustomer(db: DbOrTx, siteId: string, customerId: string): Promise<Customer> {
  if (!isUuid(customerId)) throw customerNotFound();
  const [row] = await db
    .select()
    .from(customers)
    .where(and(eq(customers.id, customerId), eq(customers.siteId, siteId)))
    .limit(1);
  if (!row) throw customerNotFound();
  return row;
}

/** The site's contact form messages from `email`, which is lowercase. */
const sentFrom = (siteId: string, email: string) =>
  and(eq(formSubmissions.siteId, siteId), sql`lower(${formSubmissions.data}->>'email') = ${email}`);

const EXCERPT_LENGTH = 300;
/** The most bookings, notes and messages of a customer shown, the newest. */
const HISTORY_LIMIT = 200;

/** The customer with their notes, newest first, and the timeline of bookings, notes and messages. */
export async function getCustomer(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  customerId: string,
): Promise<{ customer: CustomerView; notes: NoteView[]; timeline: TimelineEntry[] }> {
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  const customer = await findCustomer(deps.db, site.id, customerId);
  const booked = await deps.db
    .select()
    .from(bookings)
    .where(eq(bookings.customerId, customer.id))
    .orderBy(desc(bookings.startsAt))
    .limit(HISTORY_LIMIT);
  const views = await bookingViews(
    deps.db,
    booked.map((booking) => ({ booking, customer })),
  );
  const notes = await deps.db
    .select()
    .from(customerNotes)
    .where(eq(customerNotes.customerId, customer.id))
    .orderBy(desc(customerNotes.createdAt))
    .limit(HISTORY_LIMIT);
  const messages = customer.email
    ? await deps.db
        .select()
        .from(formSubmissions)
        .where(sentFrom(site.id, customer.email))
        .orderBy(desc(formSubmissions.createdAt))
        .limit(HISTORY_LIMIT)
    : [];
  const timeline: TimelineEntry[] = [
    ...views.map((booking) => ({ kind: "booking" as const, at: booking.startsAt, booking })),
    ...notes.map((n) => ({
      kind: "note" as const,
      at: n.createdAt.toISOString(),
      note: noteView(n),
    })),
    ...messages.map((m) => ({
      kind: "message" as const,
      at: m.createdAt.toISOString(),
      message: {
        id: m.id,
        pagePath: m.pagePath,
        status: m.status,
        excerpt: String(m.data.message ?? "").slice(0, EXCERPT_LENGTH),
      },
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return { customer: customerView(customer), notes: notes.map(noteView), timeline };
}

async function saveCustomer<T>(
  write: () => Promise<T>,
  email: string | null | undefined,
  tx: DbOrTx,
  siteId: string,
) {
  try {
    return await write();
  } catch (error) {
    if (pgErrorCode(error) !== UNIQUE_VIOLATION || !email) throw error;
    const [other] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.siteId, siteId), eq(customers.email, email)))
      .limit(1);
    throw emailTaken(other?.id);
  }
}

export async function createCustomer(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  input: CustomerInput,
): Promise<CustomerView> {
  const { followUp, ...data } = customerInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  const email = data.email?.toLowerCase() ?? null;
  const row = await saveCustomer(
    () =>
      deps.db.transaction(async (tx) => {
        const [created] = await tx
          .insert(customers)
          .values({ ...data, ...followUpColumns(followUp), email, siteId: site.id })
          .returning();
        if (!created) throw new Error("Insert returned no row");
        await recordAudit(tx, {
          actor: principal,
          workspaceId: site.workspaceId,
          siteId: site.id,
          action: "customer.create",
          details: { customerId: created.id },
        });
        return created;
      }),
    email,
    deps.db,
    site.id,
  );
  return customerView(row);
}

const updateCustomerInputSchema = customerInputSchema.partial().refine(hasChange, noChange);

export async function updateCustomer(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  customerId: string,
  input: Partial<CustomerInput>,
): Promise<CustomerView> {
  const { email, followUp, ...data } = updateCustomerInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  if (!isUuid(customerId)) throw customerNotFound();
  const lower = email?.toLowerCase() ?? email;
  const row = await saveCustomer(
    () =>
      deps.db.transaction(async (tx) => {
        const [updated] = await tx
          .update(customers)
          .set({
            ...data,
            ...followUpColumns(followUp),
            ...(lower !== undefined && { email: lower }),
          })
          .where(and(eq(customers.id, customerId), eq(customers.siteId, site.id)))
          .returning();
        if (!updated) throw customerNotFound();
        await recordAudit(tx, {
          actor: principal,
          workspaceId: site.workspaceId,
          siteId: site.id,
          action: "customer.update",
          details: { customerId, fields: Object.keys(input) },
        });
        return updated;
      }),
    lower,
    deps.db,
    site.id,
  );
  return customerView(row);
}

/** Deletes the customer with their bookings and notes, and the contact form messages from their address. */
export async function deleteCustomer(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  customerId: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  if (!isUuid(customerId)) throw customerNotFound();
  await deps.db.transaction(async (tx) => {
    const [booked] = await tx
      .select({ n: count() })
      .from(bookings)
      .where(eq(bookings.customerId, customerId));
    const [row] = await tx
      .delete(customers)
      .where(and(eq(customers.id, customerId), eq(customers.siteId, site.id)))
      .returning({ email: customers.email });
    if (!row) throw customerNotFound();
    const messages = row.email
      ? await tx
          .delete(formSubmissions)
          .where(sentFrom(site.id, row.email))
          .returning({ id: formSubmissions.id })
      : [];
    // Deleting messages takes the right to handle them; a refusal undoes the whole deletion.
    if (messages.length > 0) await authorizeSite(tx, principal, siteId, "inbox");
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "customer.delete",
      details: { customerId, bookings: booked?.n ?? 0, messages: messages.length },
    });
  });
}

export const noteInputSchema = z.strictObject({ body: z.string().trim().min(1).max(5000) });

export type NoteInput = z.input<typeof noteInputSchema>;

/** The name a note is signed with: the person's, else their address, or `API key`. */
async function authorName(db: DbOrTx, principal: Principal): Promise<string> {
  if (principal.kind !== "user") return "API key";
  const [user] = await db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, principal.userId))
    .limit(1);
  return user?.name || principal.email;
}

export async function addNote(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  customerId: string,
  input: NoteInput,
): Promise<NoteView> {
  const { body } = noteInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  return deps.db.transaction(async (tx) => {
    const customer = await findCustomer(tx, site.id, customerId);
    const [row] = await tx
      .insert(customerNotes)
      .values({
        siteId: site.id,
        customerId: customer.id,
        body,
        authorId: actorLabel(principal),
        authorName: await authorName(tx, principal),
      })
      .returning();
    if (!row) throw new Error("Insert returned no row");
    await tx.update(customers).set({ updatedAt: new Date() }).where(eq(customers.id, customer.id));
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "customer_note.create",
      details: { customerId, noteId: row.id },
    });
    return noteView(row);
  });
}

/** The note, when the principal wrote it or may manage the site's members. */
async function ownNote(
  tx: DbOrTx,
  principal: Principal,
  site: Parameters<typeof siteActionsOf>[2],
  customerId: string,
  noteId: string,
): Promise<CustomerNote> {
  if (!isUuid(customerId) || !isUuid(noteId)) throw noteNotFound();
  const [note] = await tx
    .select()
    .from(customerNotes)
    .where(
      and(
        eq(customerNotes.id, noteId),
        eq(customerNotes.customerId, customerId),
        eq(customerNotes.siteId, site.id),
      ),
    )
    .for("update");
  if (!note) throw noteNotFound();
  if (note.authorId !== actorLabel(principal)) {
    const actions = await siteActionsOf(tx, principal, site);
    if (!actions.includes("manage_members"))
      throw new AppError("forbidden", "Only its author or an owner may change a note", {
        reason: "not_author",
      });
  }
  return note;
}

export async function updateNote(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  customerId: string,
  noteId: string,
  input: NoteInput,
): Promise<NoteView> {
  const { body } = noteInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  return deps.db.transaction(async (tx) => {
    await ownNote(tx, principal, site, customerId, noteId);
    const [row] = await tx
      .update(customerNotes)
      .set({ body })
      .where(eq(customerNotes.id, noteId))
      .returning();
    if (!row) throw noteNotFound();
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "customer_note.update",
      details: { customerId, noteId },
    });
    return noteView(row);
  });
}

export async function deleteNote(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  customerId: string,
  noteId: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  await deps.db.transaction(async (tx) => {
    await ownNote(tx, principal, site, customerId, noteId);
    await tx.delete(customerNotes).where(eq(customerNotes.id, noteId));
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "customer_note.delete",
      details: { customerId, noteId },
    });
  });
}

/** A CSV field: quoted, and kept from being read as a formula by spreadsheets. */
function csvField(value: string | number | null): string {
  if (value === null) return "";
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

/**
 * The customers of the site that match the filter as CSV, by name; every one without a filter.
 * The export is recorded in the audit log, with the names of the filters and never their values.
 */
export async function exportCustomers(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
  siteId: string,
  query: CustomerFilter = {},
): Promise<string> {
  const filter = customerFilterSchema.parse(query);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  const rows = await deps.db
    .select({
      customer: customers,
      bookings: count(bookings.id),
      lastBookingAt: max(bookings.startsAt),
    })
    .from(customers)
    .leftJoin(bookings, eq(bookings.customerId, customers.id))
    .where(customerFilter(site.id, filter, deps.clock.now()))
    .groupBy(customers.id)
    .orderBy(asc(sql`lower(${customers.name})`), asc(customers.id));
  await recordAudit(deps.db, {
    actor: principal,
    workspaceId: site.workspaceId,
    siteId: site.id,
    action: "customer.export",
    details: { customers: rows.length, filters: Object.keys(filter) },
  });
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r.customer.fields)))].sort(byText);
  const header = [
    "name",
    "email",
    "phone",
    "tags",
    "created_at",
    "bookings",
    "last_booking_at",
    "follow_up_on",
    "follow_up_note",
    ...keys,
  ].map(csvField);
  const lines = rows.map((r) =>
    [
      r.customer.name,
      r.customer.email,
      r.customer.phone,
      r.customer.tags.join(", "),
      r.customer.createdAt.toISOString(),
      r.bookings,
      r.lastBookingAt?.toISOString() ?? null,
      r.customer.followUpOn,
      r.customer.followUpNote,
      ...keys.map((key) =>
        Object.hasOwn(r.customer.fields, key) ? (r.customer.fields[key] ?? null) : null,
      ),
    ]
      .map(csvField)
      .join(","),
  );
  return `${[header.join(","), ...lines].join("\r\n")}\r\n`;
}
