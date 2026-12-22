import { createHmac } from "node:crypto";
import {
  and,
  count,
  eq,
  formSubmissions,
  gt,
  isLive,
  type SQL,
  sites,
  snapshots,
  sql,
} from "@forge/db";
import {
  type ContactFormProps,
  contactFormFields,
  contactFormInputs,
  emailAddressSchema,
  findContactForm,
  hasControlCharacter,
  pagePathSchema,
  prefixedPath,
  sectionIdSchema,
  siteLanguages,
  siteLocales,
  translateDocument,
} from "@forge/schema";
import ipaddr from "ipaddr.js";
import { z } from "zod";
import { AppError } from "../../errors";
import type { Logger } from "../../logger";
import { isUuid } from "../db";
import type { ServiceDeps } from "../deps";
import { type Mailer, mailErrorCode } from "./mailer";
import { type SubmissionData, submissionMail } from "./message";
import type { CaptchaVerifier } from "./turnstile";

const IP_WINDOW_MS = 10 * 60_000;
const SITE_WINDOW_MS = 60 * 60_000;
const USER_AGENT_LENGTH = 300;

export type FormSettings = {
  /** Key of the HMAC that turns a visitor's address into `ip_hash`. */
  ipSalt: string;
  /** Submissions accepted per visitor and site in 10 minutes, and per site in an hour. */
  rateLimits: { perIp: number; perSite: number };
};

/** What receiving a submission needs. */
export type FormDeps = Pick<ServiceDeps, "db" | "clock"> & {
  logger: Logger;
  forms: FormSettings;
  mailer: Mailer;
  /** Set when Turnstile is configured: every submission must carry a token it accepts. */
  captcha: CaptchaVerifier | null;
};

export const submissionInputSchema = z.strictObject({
  siteId: z.string().max(64),
  snapshotId: z.string().max(64),
  sectionId: sectionIdSchema,
  pagePath: pagePathSchema,
  fields: z
    .record(z.string().max(64), z.string().max(20_000))
    .refine((fields) => Object.keys(fields).length <= 50, "At most 50 fields"),
  ip: z.string().max(64).optional(),
  /** The hostname the visitor posted to, which a Turnstile token must have been solved on. */
  hostname: z.string().max(253).optional(),
  userAgent: z.string().max(2_000).optional(),
  turnstileToken: z.string().max(2_048).optional(),
  /** The further language the form was shown in; its page path then has the language prefix. */
  locale: z.enum(siteLocales).optional(),
});

export type SubmissionInput = z.input<typeof submissionInputSchema>;

export type FieldIssue = { field: string; reason: "required" | "too_long" | "invalid" };

const consentValues = new Set(["yes", "on", "true", "1"]);

/**
 * The values a contact form accepts from what was posted: only the inputs the form shows,
 * trimmed, within their lengths, the e-mail a valid address, the required ones present and
 * the consent box ticked when the form asks for it. Other values are dropped.
 */
export function parseSubmissionFields(
  props: ContactFormProps,
  posted: Record<string, string>,
): { data: SubmissionData; issues: FieldIssue[] } {
  const data: SubmissionData = {};
  const issues: FieldIssue[] = [];
  for (const { name, required } of contactFormFields(props)) {
    const raw = Object.hasOwn(posted, name) ? (posted[name] ?? "") : "";
    const value =
      name === "message" ? raw.replace(/\r\n?/g, "\n").trim() : raw.replace(/\s+/g, " ").trim();
    if (value === "") {
      if (required) issues.push({ field: name, reason: "required" });
      continue;
    }
    if (value.length > contactFormInputs[name].maxLength)
      issues.push({ field: name, reason: "too_long" });
    else if (
      hasControlCharacter(value) ||
      (name === "email" && !emailAddressSchema.safeParse(value).success)
    )
      issues.push({ field: name, reason: "invalid" });
    else data[name] = value;
  }
  if (props.consentText) {
    const ticked = Object.hasOwn(posted, "consent") && consentValues.has(posted.consent ?? "");
    if (ticked) data.consent = props.consentText;
    else issues.push({ field: "consent", reason: "required" });
  }
  return { data, issues };
}

/**
 * The part of an address that names a visitor: the whole IPv4 address, the /64 of IPv6.
 * Visitors without a valid address share the key `unknown`, so they share one rate limit.
 */
function addressKey(ip: string | undefined): string {
  if (!ip || !(ipaddr.IPv4.isValidFourPartDecimal(ip) || ipaddr.IPv6.isValid(ip))) return "unknown";
  const address = ipaddr.process(ip);
  if (address.kind() === "ipv4") return address.toString();
  return `${(address as ipaddr.IPv6).parts.slice(0, 4).join(":")}::/64`;
}

/** HMAC-SHA256 of the visitor's address with `FORMS_IP_SALT`, cut to 32 hex digits. */
export function hashIp(ip: string | undefined, salt: string): string {
  return createHmac("sha256", salt).update(addressKey(ip)).digest("hex").slice(0, 32);
}

/**
 * Stores a contact form submission the renderer received on a published site and e-mails
 * it to the business when the site is live. The form comes from the site's published
 * snapshot, which `snapshotId` must name: only its inputs are kept. Refuses with
 * `form_not_found` (404), `invalid_submission` (422), `captcha_failed` (400) and
 * `rate_limited` (429). A submission that is not e-mailed, because the site is not live,
 * has no recipient or the e-mail fails, is kept with the reason on it.
 */
export async function receiveSubmission(
  deps: FormDeps,
  rawInput: SubmissionInput,
): Promise<{ id: string; mailStatus: "sent" | "failed" | "skipped" }> {
  const input = submissionInputSchema.parse(rawInput);
  const notFound = () =>
    new AppError("form_not_found", "No such contact form on the published site");
  if (!isUuid(input.siteId) || !isUuid(input.snapshotId)) throw notFound();
  const [row] = await deps.db
    .select({ status: sites.status, document: snapshots.document })
    .from(sites)
    .innerJoin(snapshots, eq(snapshots.id, sites.publishedSnapshotId))
    .where(and(eq(sites.id, input.siteId), eq(sites.publishedSnapshotId, input.snapshotId)))
    .limit(1);
  if (!row || row.status === "archived") throw notFound();
  const { locale } = input;
  if (locale && !siteLanguages(row.document, "published").includes(locale)) throw notFound();
  const shown = locale ? translateDocument(row.document, locale) : row.document;
  const form = findContactForm(shown, input.sectionId);
  const path = form && locale ? prefixedPath(locale, form.page.path) : form?.page.path;
  if (!form || path !== input.pagePath) throw notFound();

  const { data, issues } = parseSubmissionFields(form.props, input.fields);
  if (issues.length > 0)
    throw new AppError("invalid_submission", "The form is not filled in correctly", { issues });

  if (deps.captcha) {
    const accepted =
      input.turnstileToken !== undefined &&
      (await deps.captcha.verify(input.turnstileToken, {
        ip: input.ip,
        hostname: input.hostname,
      }));
    if (!accepted) throw new AppError("captcha_failed", "The captcha was not solved");
  }

  const now = deps.clock.now();
  const ipHash = hashIp(input.ip, deps.forms.ipSalt);
  const { perIp, perSite } = deps.forms.rateLimits;
  const { id, live } = await deps.db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`form_submissions:${input.siteId}`}, 0))`,
    );
    const recent = (since: number, ...conditions: SQL[]) =>
      tx
        .select({ n: count() })
        .from(formSubmissions)
        .where(
          and(
            eq(formSubmissions.siteId, input.siteId),
            gt(formSubmissions.createdAt, new Date(now.getTime() - since)),
            ...conditions,
          ),
        )
        .then(([result]) => result?.n ?? 0);
    if (
      (await recent(IP_WINDOW_MS, eq(formSubmissions.ipHash, ipHash))) >= perIp ||
      (await recent(SITE_WINDOW_MS)) >= perSite
    )
      throw new AppError("rate_limited", "Too many messages; try again later");
    const [inserted] = await tx
      .insert(formSubmissions)
      .values({
        siteId: input.siteId,
        pagePath: input.pagePath,
        sectionId: input.sectionId,
        data,
        ipHash,
        userAgent: input.userAgent?.slice(0, USER_AGENT_LENGTH) ?? null,
        createdAt: now,
      })
      .returning({ id: formSubmissions.id });
    if (!inserted) throw new Error("Insert returned no row");
    // A site that goes live after this read did so after the message, which then waits in the inbox.
    const [site] = await tx
      .select({ status: sites.status, liveAt: sites.liveAt })
      .from(sites)
      .where(eq(sites.id, input.siteId))
      .for("share");
    return { id: inserted.id, live: site !== undefined && isLive(site) };
  });

  const logger = deps.logger.child({ submissionId: id, siteId: input.siteId });
  const to = form.props.recipient || row.document.site.business?.email;
  let mailStatus: "sent" | "failed" | "skipped";
  let mailError: string | null = null;
  if (!live) {
    mailStatus = "skipped";
    mailError = "site_not_live";
  } else if (!to) {
    mailStatus = "skipped";
    mailError = "no_recipient";
  } else {
    try {
      await deps.mailer.send(
        submissionMail({
          to,
          siteName: row.document.site.name,
          locale: row.document.site.locale,
          data,
          pagePath: input.pagePath,
          createdAt: now,
        }),
      );
      mailStatus = "sent";
    } catch (error) {
      mailStatus = "failed";
      mailError = mailErrorCode(error);
    }
  }
  await deps.db
    .update(formSubmissions)
    .set({ mailStatus, mailError })
    .where(eq(formSubmissions.id, id));
  if (mailStatus === "sent") logger.info("Form submission received and mailed");
  else logger.warn({ mailStatus, mailError }, "Form submission received but not mailed");
  return { id, mailStatus };
}
