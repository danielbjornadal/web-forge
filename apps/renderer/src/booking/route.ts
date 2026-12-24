import type { BlockList } from "node:net";
import { findBookingSection, type SiteDocument, type SiteLocale } from "@forge/schema";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { AppEnv } from "../app";
import { clientIp, HONEYPOT, readBody, TIMESTAMP, TURNSTILE } from "../forms/route";
import { checkFormToken } from "../forms/token";
import type { BookingAnswer, BookingApi } from "./api";

export type BookingSettings = {
  api: BookingApi;
  /** Checks the `_ts` a booking carries, as for contact forms. */
  signingSecret: string;
  trustedProxies: BlockList;
  clientIpHeader: string;
};

/** What the booking script asks for with the token of a booking's link, by the last part of the path here and at the API. */
const linkActions = ["manage", "cancel", "feedback", "stop-feedback"] as const;
type LinkAction = (typeof linkActions)[number];

export const isLinkAction = (action: string): action is LinkAction =>
  (linkActions as readonly string[]).includes(action);

/** What the booking script asks for: the section's offer, free times, booking, and a booking's link. */
export type BookingAction = "info" | "slots" | "book" | LinkAction;

type Ctx = Context<AppEnv>;

const noStore = { "Cache-Control": "no-store" };
const MAX_QUERY_LENGTH = 64;

/** The API's refusals the script tells apart, by the API's error code. */
const refusals: Record<string, { code: string; status: ContentfulStatusCode }> = {
  booking_not_found: { code: "closed", status: 404 },
  slot_taken: { code: "slot_taken", status: 409 },
  invalid_submission: { code: "invalid", status: 422 },
  captcha_failed: { code: "captcha_failed", status: 400 },
  rate_limited: { code: "rate_limited", status: 429 },
  not_found: { code: "link_invalid", status: 404 },
  conflict: { code: "too_late", status: 409 },
  validation_failed: { code: "invalid", status: 422 },
};

/** The conflicts the script tells apart, by the reason the API gives. */
const conflicts: Record<string, string> = {
  status: "not_held",
  feedback_given: "feedback_given",
  feedback_closed: "feedback_closed",
};

function errorOf(body: unknown): { code?: string; details?: unknown } {
  const error = (body as { error?: { code?: unknown; details?: unknown } } | undefined)?.error;
  return {
    code: typeof error?.code === "string" ? error.code : undefined,
    details: error?.details,
  };
}

/** The answer to the script: the API's body on success, else `{ ok: false, code }`. */
function relay(
  c: Ctx,
  answer: BookingAnswer,
  success: number,
  headers: Record<string, string> = noStore,
): Response {
  if (answer.status === success) return c.json(answer.body as object, 200, headers);
  if (answer.status === "unavailable")
    return c.json({ ok: false, code: "unavailable" }, 502, noStore);
  const { code, details } = errorOf(answer.body);
  const reason = (details as { reason?: unknown } | undefined)?.reason;
  const conflict = code === "conflict" && typeof reason === "string" && conflicts[reason];
  const refusal = conflict
    ? { code: conflict, status: 409 as const }
    : code
      ? refusals[code]
      : undefined;
  if (!refusal) return c.json({ ok: false, code: "unavailable" }, 502, noStore);
  const issues = (details as { issues?: unknown } | undefined)?.issues;
  return c.json(
    { ok: false, code: refusal.code, ...(issues ? { issues } : {}) },
    refusal.status,
    noStore,
  );
}

/** The feedback form's values as the API takes them. */
const feedbackOf = (values: ReadonlyMap<string, string>) => ({
  rating: Number(values.get("rating")),
  comment: values.get("comment") ?? "",
  displayName: values.get("displayName") ?? "",
  publish: values.get("publish") === "yes",
});

/** The free-time query the script sends, limited to the names the API reads. */
function slotQuery(c: Ctx): URLSearchParams {
  const query = new URLSearchParams();
  for (const name of ["serviceId", "employeeId", "from", "to"]) {
    const value = c.req.query(name);
    if (value) query.set(name, value.slice(0, MAX_QUERY_LENGTH));
  }
  return query;
}

/**
 * A booking section's reads in a draft preview: what it offers and its free times, as
 * visitors will see them once the site takes bookings. A preview never books.
 */
export async function previewBookingRequest(
  c: Ctx,
  input: {
    siteId: string;
    document: SiteDocument;
    sectionId: string;
    action: "info" | "slots";
    settings: BookingSettings;
  },
): Promise<Response> {
  if (!findBookingSection(input.document, input.sectionId))
    return c.json({ ok: false, code: "closed" }, 404, noStore);
  const path = input.action === "info" ? "draft/bookings" : `draft/bookings/slots?${slotQuery(c)}`;
  return relay(c, await input.settings.api.call(input.siteId, path, { method: "GET" }), 200);
}

/**
 * A request of a booking section's script on a published site, forwarded to the content
 * API. Posting a booking is checked like a contact form: a filled honeypot or a post sooner
 * than 3 seconds after the page was rendered is answered as booked and dropped.
 */
export async function bookingRequest(
  c: Ctx,
  input: {
    siteId: string;
    snapshotId: string;
    /** The hostname the request was sent to. */
    hostname: string;
    document: SiteDocument;
    /** The further language of the page the section is on; absent for the main language. */
    locale?: SiteLocale | undefined;
    sectionId: string;
    action: BookingAction;
    settings: BookingSettings;
    now: Date;
  },
): Promise<Response> {
  const { siteId, sectionId, settings } = input;
  const found = findBookingSection(input.document, sectionId);
  if (!found) return c.json({ ok: false, code: "closed" }, 404, noStore);
  const section = `snapshots/${encodeURIComponent(input.snapshotId)}/bookings/${encodeURIComponent(sectionId)}`;

  if (input.action === "info")
    return relay(c, await settings.api.call(siteId, section, { method: "GET" }), 200, {
      "Cache-Control": "public, max-age=15",
    });
  if (input.action === "slots")
    return relay(
      c,
      await settings.api.call(siteId, `${section}/slots?${slotQuery(c)}`, { method: "GET" }),
      200,
      {
        "Cache-Control": "public, max-age=5",
      },
    );

  const body = await readBody(c.req.raw);
  if (!body.ok) return c.json({ ok: false, code: "invalid" }, body.status, noStore);
  const { values } = body;
  if (isLinkAction(input.action)) {
    const token = values.get("token")?.slice(0, 200) ?? "";
    const answer = input.action === "feedback" ? feedbackOf(values) : {};
    return relay(
      c,
      await settings.api.call(siteId, `bookings/${input.action}`, {
        method: "POST",
        body: { token, ...answer },
      }),
      200,
    );
  }

  const logger = c.get("logger");
  const dropped = (reason: string) => {
    logger.info({ siteId, sectionId, reason }, "Booking dropped");
    return c.json({ ok: true, status: "requested" }, 200, noStore);
  };
  if (values.get(HONEYPOT)?.trim()) return dropped("honeypot");
  const timing = checkFormToken(
    settings.signingSecret,
    values.get(TIMESTAMP),
    { siteId, sectionId },
    input.now,
  );
  if (timing === "invalid") return c.json({ ok: false, code: "invalid" }, 400, noStore);
  if (timing === "too_fast") return dropped("too_fast");
  const fields: Record<string, string> = {};
  for (const [name, value] of values)
    if (name !== HONEYPOT && name !== TIMESTAMP && name !== TURNSTILE) fields[name] = value;
  const ip = clientIp(c, settings.trustedProxies, settings.clientIpHeader);
  const turnstileToken = values.get(TURNSTILE);
  const answer = await settings.api.call(siteId, section, {
    method: "POST",
    body: {
      pagePath: found.page.path,
      fields,
      hostname: input.hostname,
      ...(input.locale && { locale: input.locale }),
      ...(ip && { ip }),
      ...(turnstileToken && { turnstileToken }),
    },
  });
  if (answer.status === 201) return c.json({ ok: true, ...(answer.body as object) }, 200, noStore);
  logger.info({ siteId, sectionId, status: answer.status }, "Booking refused");
  return relay(c, answer, 201);
}
