import {
  and,
  count,
  customers,
  desc,
  eq,
  type FormSubmission,
  formSubmissions,
  inArray,
  type SQL,
  submissionStatuses,
} from "@forge/db";
import { z } from "zod";
import { authorizeSite, type SiteRow, siteActionsOf } from "../../auth/authorize";
import type { Principal } from "../../auth/principal";
import { AppError } from "../../errors";
import { recordAudit } from "../audit";
import { type DbOrTx, isUuid } from "../db";
import type { ServiceDeps } from "../deps";
import type { SubmissionData } from "./message";

/**
 * The inbox of a site's contact forms in the Studio: members read submissions and mark
 * them read, answered or spam, or delete them. Who of the site's customers sent one is shown
 * to those who handle customers, and where it came from (`ipHash`, `userAgent`) to platform
 * admins only.
 */

export type SubmissionStatus = (typeof submissionStatuses)[number];

const mailSkippedReasons = ["site_not_live", "no_recipient"] as const;
type MailSkippedReason = (typeof mailSkippedReasons)[number];

const isMailSkippedReason = (value: string | null): value is MailSkippedReason =>
  (mailSkippedReasons as readonly (string | null)[]).includes(value);

export type SubmissionView = {
  id: string;
  createdAt: string;
  pagePath: string;
  sectionId: string;
  status: SubmissionStatus;
  data: SubmissionData;
  mailStatus: FormSubmission["mailStatus"];
  /** Set while the e-mail about a `pending` submission has failed and is tried again. */
  mailRetrying?: true;
  /** Why a `skipped` submission was not e-mailed. */
  mailSkippedReason?: MailSkippedReason;
  /**
   * The site's customer with the sender's e-mail address, or null without one. Left out for
   * those who may not see customers.
   */
  customer?: { id: string; name: string } | null;
  /** Platform admins only. */
  ipHash?: string | null;
  /** Platform admins only. */
  userAgent?: string | null;
};

function view(row: FormSubmission, principal: Principal): SubmissionView {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    pagePath: row.pagePath,
    sectionId: row.sectionId,
    status: row.status,
    data: row.data as SubmissionData,
    mailStatus: row.mailStatus,
    ...(row.mailStatus === "pending" && row.mailError !== null && { mailRetrying: true as const }),
    ...(row.mailStatus === "skipped" &&
      isMailSkippedReason(row.mailError) && { mailSkippedReason: row.mailError }),
    ...(principal.kind === "user" &&
      principal.isPlatformAdmin && { ipHash: row.ipHash, userAgent: row.userAgent }),
  };
}

const senderAddress = (row: FormSubmission) =>
  ((row.data as SubmissionData).email ?? "").toLowerCase();

/** The rows as `principal` sees them. */
async function views(
  db: DbOrTx,
  principal: Principal,
  site: SiteRow,
  rows: FormSubmission[],
): Promise<SubmissionView[]> {
  // Nobody reads the customers of an archived site.
  const seesCustomers =
    site.status !== "archived" && (await siteActionsOf(db, principal, site)).includes("bookings");
  if (!seesCustomers) return rows.map((row) => view(row, principal));
  const addresses = [...new Set(rows.map(senderAddress))].filter(Boolean);
  const known =
    addresses.length > 0
      ? await db
          .select({ id: customers.id, name: customers.name, email: customers.email })
          .from(customers)
          .where(and(eq(customers.siteId, site.id), inArray(customers.email, addresses)))
      : [];
  const byAddress = new Map(known.map(({ id, name, email }) => [email, { id, name }]));
  return rows.map((row) => ({
    ...view(row, principal),
    customer: byAddress.get(senderAddress(row)) ?? null,
  }));
}

async function oneView(
  db: DbOrTx,
  principal: Principal,
  site: SiteRow,
  row: FormSubmission,
): Promise<SubmissionView> {
  const [shown] = await views(db, principal, site, [row]);
  if (!shown) throw new Error("No view of the submission");
  return shown;
}

export const listSubmissionsQuerySchema = z.strictObject({
  status: z.preprocess((v) => (v === "" ? undefined : v), z.enum(submissionStatuses).optional()),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListSubmissionsQuery = z.input<typeof listSubmissionsQuerySchema>;

/** The site's submissions, newest first, and how many match in all. */
export async function listSubmissions(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  query: ListSubmissionsQuery,
): Promise<{ items: SubmissionView[]; total: number }> {
  const { status, limit, offset } = listSubmissionsQuerySchema.parse(query);
  const site = await authorizeSite(deps.db, principal, siteId, "inbox", {
    allowArchived: true,
  });
  const conditions: SQL[] = [eq(formSubmissions.siteId, site.id)];
  if (status) conditions.push(eq(formSubmissions.status, status));
  const where = and(...conditions);
  const rows = await deps.db
    .select()
    .from(formSubmissions)
    .where(where)
    .orderBy(desc(formSubmissions.createdAt), desc(formSubmissions.id))
    .limit(limit)
    .offset(offset);
  const [total] = await deps.db.select({ n: count() }).from(formSubmissions).where(where);
  return { items: await views(deps.db, principal, site, rows), total: total?.n ?? 0 };
}

const notFound = () => new AppError("not_found", "Submission not found");

async function findSubmission(
  deps: Pick<ServiceDeps, "db">,
  siteId: string,
  submissionId: string,
): Promise<FormSubmission> {
  if (!isUuid(submissionId)) throw notFound();
  const [row] = await deps.db
    .select()
    .from(formSubmissions)
    .where(and(eq(formSubmissions.id, submissionId), eq(formSubmissions.siteId, siteId)))
    .limit(1);
  if (!row) throw notFound();
  return row;
}

export async function getSubmission(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  submissionId: string,
): Promise<SubmissionView> {
  const site = await authorizeSite(deps.db, principal, siteId, "inbox", {
    allowArchived: true,
  });
  return oneView(deps.db, principal, site, await findSubmission(deps, site.id, submissionId));
}

export const updateSubmissionInputSchema = z.strictObject({
  status: z.enum(submissionStatuses),
});

export type UpdateSubmissionInput = z.input<typeof updateSubmissionInputSchema>;

/** Marks a submission new, read, answered or spam. */
export async function updateSubmission(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  submissionId: string,
  input: UpdateSubmissionInput,
): Promise<SubmissionView> {
  const { status } = updateSubmissionInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "inbox");
  if (!isUuid(submissionId)) throw notFound();
  return deps.db.transaction(async (tx) => {
    const [before] = await tx
      .select({ status: formSubmissions.status })
      .from(formSubmissions)
      .where(and(eq(formSubmissions.id, submissionId), eq(formSubmissions.siteId, site.id)))
      .for("update");
    if (!before) throw notFound();
    const [row] = await tx
      .update(formSubmissions)
      .set({ status })
      .where(eq(formSubmissions.id, submissionId))
      .returning();
    if (!row) throw notFound();
    if (before.status !== status)
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId: site.id,
        action: "form_submission.update_status",
        details: { submissionId, from: before.status, to: status },
      });
    return oneView(tx, principal, site, row);
  });
}

export async function deleteSubmission(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  submissionId: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "inbox");
  if (!isUuid(submissionId)) throw notFound();
  await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .delete(formSubmissions)
      .where(and(eq(formSubmissions.id, submissionId), eq(formSubmissions.siteId, site.id)))
      .returning({ id: formSubmissions.id });
    if (!row) throw notFound();
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "form_submission.delete",
      details: { submissionId },
    });
  });
}
