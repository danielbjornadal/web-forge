import {
  and,
  asc,
  bookings,
  type Customer,
  type CustomerNote,
  count,
  customerNotes,
  customers,
  desc,
  eq,
  formSubmissions,
  max,
  or,
  type SQL,
  sql,
  users,
} from "@forge/db";
import { z } from "zod";
import { authorizeSite, siteActionsOf } from "../../auth/authorize";
import { actorLabel, type Principal } from "../../auth/principal";
import { AppError } from "../../errors";
import { recordAudit } from "../audit";
import { type DbOrTx, isUuid, pgErrorCode, UNIQUE_VIOLATION } from "../db";
import type { ServiceDeps } from "../deps";
import { type BookingView, bookingView } from "./common";

/**
 * The customer register of a site: who booked, what staff noted about them, and what they
 * wrote with the contact form from the same address. People and keys with `bookings`
 * read and change it.
 */

export type CustomerView = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

export type CustomerSummary = CustomerView & { bookings: number; lastBookingAt: string | null };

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

const contactFields = {
  name: z.string().trim().min(1).max(200),
  email: z.email().max(320).nullable().optional(),
  phone: z.string().trim().max(50).nullable().optional(),
};

export const customerInputSchema = z.strictObject({
  ...contactFields,
  tags: tagsSchema.optional(),
});

export type CustomerInput = z.input<typeof customerInputSchema>;

export type ContactDetails = { name: string; email?: string | null; phone?: string | null };

const emailTaken = (customerId?: string) =>
  new AppError("conflict", "Another customer has this e-mail address", {
    reason: "email_taken",
    ...(customerId && { customerId }),
  });

/**
 * The customer a booking with these details belongs to: the one with the same e-mail
 * address, whose phone is filled in only when it has none, or a new one. Run under the
 * site's booking lock, so two bookings of a new address make one customer.
 */
export async function customerForBooking(
  tx: DbOrTx,
  siteId: string,
  details: ContactDetails,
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
      if (existing.phone || !phone) return existing;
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

export const listCustomersQuerySchema = z.strictObject({
  q: z.string().trim().max(200).optional(),
  tag: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListCustomersQuery = z.input<typeof listCustomersQuerySchema>;

const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

function customerFilter(siteId: string, query: { q?: string; tag?: string }): SQL | undefined {
  const pattern = query.q ? likePattern(query.q) : null;
  return and(
    eq(customers.siteId, siteId),
    pattern
      ? or(
          sql`${customers.name} ilike ${pattern}`,
          sql`${customers.email} ilike ${pattern}`,
          sql`${customers.phone} ilike ${pattern}`,
        )
      : undefined,
    query.tag ? sql`${query.tag} = any(${customers.tags})` : undefined,
  );
}

/** Customers by name, with how many bookings each has and when the last one starts. */
export async function listCustomers(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  query: ListCustomersQuery,
): Promise<{ items: CustomerSummary[]; total: number }> {
  const { limit, offset, ...filter } = listCustomersQuerySchema.parse(query);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  const where = customerFilter(site.id, filter);
  const rows = await deps.db
    .select({
      customer: customers,
      bookings: count(bookings.id),
      lastBookingAt: max(bookings.startsAt),
    })
    .from(customers)
    .leftJoin(bookings, eq(bookings.customerId, customers.id))
    .where(where)
    .groupBy(customers.id)
    .orderBy(asc(sql`lower(${customers.name})`), asc(customers.id))
    .limit(limit)
    .offset(offset);
  const [total] = await deps.db.select({ n: count() }).from(customers).where(where);
  return {
    items: rows.map((r) => ({
      ...customerView(r.customer),
      bookings: r.bookings,
      lastBookingAt: r.lastBookingAt?.toISOString() ?? null,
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
  const contact = {
    id: customer.id,
    name: customer.name,
    email: customer.email,
    phone: customer.phone,
  };
  const booked = await deps.db
    .select()
    .from(bookings)
    .where(eq(bookings.customerId, customer.id))
    .orderBy(desc(bookings.startsAt))
    .limit(HISTORY_LIMIT);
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
        .where(
          and(
            eq(formSubmissions.siteId, site.id),
            sql`lower(${formSubmissions.data}->>'email') = ${customer.email}`,
          ),
        )
        .orderBy(desc(formSubmissions.createdAt))
        .limit(HISTORY_LIMIT)
    : [];
  const timeline: TimelineEntry[] = [
    ...booked.map((b) => ({
      kind: "booking" as const,
      at: b.startsAt.toISOString(),
      booking: bookingView(b, contact),
    })),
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
  const data = customerInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  const email = data.email?.toLowerCase() ?? null;
  const row = await saveCustomer(
    () =>
      deps.db.transaction(async (tx) => {
        const [created] = await tx
          .insert(customers)
          .values({ ...data, email, siteId: site.id })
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

export async function updateCustomer(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  customerId: string,
  input: Partial<CustomerInput>,
): Promise<CustomerView> {
  const { email, ...data } = customerInputSchema.partial().parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  if (!isUuid(customerId)) throw customerNotFound();
  const lower = email?.toLowerCase() ?? email;
  const row = await saveCustomer(
    () =>
      deps.db.transaction(async (tx) => {
        const [updated] = await tx
          .update(customers)
          .set({ ...data, ...(lower !== undefined && { email: lower }) })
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

/** Deletes the customer with their bookings and notes. */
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
      .returning({ id: customers.id });
    if (!row) throw customerNotFound();
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "customer.delete",
      details: { customerId, bookings: booked?.n ?? 0 },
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

/** Every customer of the site as CSV, by name; the export is recorded in the audit log. */
export async function exportCustomers(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
): Promise<string> {
  const site = await authorizeSite(deps.db, principal, siteId, "bookings");
  const rows = await deps.db
    .select({
      customer: customers,
      bookings: count(bookings.id),
      lastBookingAt: max(bookings.startsAt),
    })
    .from(customers)
    .leftJoin(bookings, eq(bookings.customerId, customers.id))
    .where(eq(customers.siteId, site.id))
    .groupBy(customers.id)
    .orderBy(asc(sql`lower(${customers.name})`), asc(customers.id));
  await recordAudit(deps.db, {
    actor: principal,
    workspaceId: site.workspaceId,
    siteId: site.id,
    action: "customer.export",
    details: { customers: rows.length },
  });
  const header = ["name", "email", "phone", "tags", "created_at", "bookings", "last_booking_at"];
  const lines = rows.map((r) =>
    [
      r.customer.name,
      r.customer.email,
      r.customer.phone,
      r.customer.tags.join(", "),
      r.customer.createdAt.toISOString(),
      r.bookings,
      r.lastBookingAt?.toISOString() ?? null,
    ]
      .map(csvField)
      .join(","),
  );
  return `${[header.join(","), ...lines].join("\r\n")}\r\n`;
}
