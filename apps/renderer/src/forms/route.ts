import { type BlockList, isIP } from "node:net";
import { findContactForm, prefixedPath, type SiteDocument, type SiteLocale } from "@forge/schema";
import { messages } from "@forge/sections";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";
import type { AppEnv } from "../app";
import type { FormsApi } from "./api";
import { isTrusted } from "./proxies";
import { checkFormToken } from "./token";

/** The largest form body the renderer reads, in bytes. */
export const FORM_BODY_LIMIT = 32 * 1024;
const USER_AGENT_LENGTH = 300;

/** Inputs the renderer reads itself and never forwards. */
export const HONEYPOT = "website";
export const TIMESTAMP = "_ts";
export const TURNSTILE = "cf-turnstile-response";

export type FormSettings = {
  /** Signs and checks the `_ts` of every form; only the renderer holds it. */
  signingSecret: string;
  api: FormsApi;
  /** Cloudflare Turnstile site key; set, forms show the widget and the API checks its answer. */
  turnstileSiteKey?: string;
  /** Peers whose `clientIpHeader` names the visitor: the proxies in front of the renderer. */
  trustedProxies: BlockList;
  /** The header that names the visitor, lowercase: `x-real-ip`, or `cf-connecting-ip` behind Cloudflare. */
  clientIpHeader: string;
};

type Ctx = Context<AppEnv>;

type Body = { ok: true; values: Map<string, string> } | { ok: false; status: 400 | 413 };

async function readLimited(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > FORM_BODY_LIMIT) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > FORM_BODY_LIMIT) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** The posted values: `application/x-www-form-urlencoded`, or a JSON object of strings. */
export async function readBody(request: Request): Promise<Body> {
  const type = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded" && type !== "application/json")
    return { ok: false, status: 400 };
  const text = await readLimited(request);
  if (text === null) return { ok: false, status: 413 };
  const values = new Map<string, string>();
  if (type === "application/json") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, status: 400 };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return { ok: false, status: 400 };
    for (const [name, value] of Object.entries(parsed))
      if (typeof value === "string") values.set(name, value);
      else if (value === true) values.set(name, "yes");
  } else {
    for (const [name, value] of new URLSearchParams(text))
      if (!values.has(name)) values.set(name, value);
  }
  return { ok: true, values };
}

/**
 * Whether the browser says a post was sent from a page other than the site's own: from
 * another site, also a sibling under the sites domain, which counts as same-site, or from
 * an opaque origin. Clients that send neither header pass; the signed time stamp, the
 * honeypot and the rate limits apply to them.
 */
export function crossOriginPost(c: Ctx, host: string): boolean {
  const fetchSite = c.req.header("sec-fetch-site");
  if (fetchSite !== undefined && fetchSite !== "same-origin" && fetchSite !== "none") return true;
  const origin = c.req.header("origin");
  if (origin === undefined) return false;
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

function peerAddress(c: Ctx): string | undefined {
  try {
    const address = getConnInfo(c).remote.address;
    return address && isIP(address) ? address : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The visitor's address: the header `clientIpHeader` when the connection comes from a trusted
 * proxy, otherwise the connection's peer, so a visitor cannot choose the address they are
 * rate-limited by.
 */
export function clientIp(
  c: Ctx,
  trustedProxies: BlockList,
  clientIpHeader: string,
): string | undefined {
  const peer = peerAddress(c);
  if (!peer || !isTrusted(trustedProxies, peer)) return peer;
  const real = c.req.header(clientIpHeader)?.trim();
  return real && isIP(real) ? real : peer;
}

/**
 * A contact form post to a published site: drops bot posts as if they were sent, forwards
 * the rest to the content API, and answers a form post with a redirect back to the page and
 * a post from the site script (`Accept: application/json`) with `{ ok, message }`.
 */
export async function receiveFormPost(
  c: Ctx,
  input: {
    siteId: string;
    snapshotId: string;
    /** The hostname the post was sent to. */
    hostname: string;
    /** The published document, translated when the form was shown in a further language. */
    document: SiteDocument;
    /** The further language the form was shown in; absent for the main language. */
    locale?: SiteLocale | undefined;
    sectionId: string;
    settings: FormSettings;
    now: Date;
    errorResponse: (status: 400 | 404 | 413) => Response;
  },
): Promise<Response> {
  const { sectionId, document, locale } = input;
  const form = findContactForm(document, sectionId);
  if (!form) return input.errorResponse(404);
  const pagePath = locale ? prefixedPath(locale, form.page.path) : form.page.path;
  const logger = c.get("logger");
  const text = messages[document.site.locale].form;
  const sentMessage = form.props.successMessage || text.sent;
  const wantsJson = (c.req.header("accept") ?? "").includes("application/json");
  const noStore = { "Cache-Control": "no-store" };

  const sent = () =>
    wantsJson
      ? c.json({ ok: true, message: sentMessage }, 200, noStore)
      : c.redirect(`${pagePath}?sent=1#${sectionId}`, 303);
  const failed = (status: 400 | 413 | 422 | 429 | 502, redirect: boolean) => {
    if (wantsJson) return c.json({ ok: false, message: text.failed }, status, noStore);
    if (redirect) return c.redirect(`${pagePath}?sent=error#${sectionId}`, 303);
    return input.errorResponse(status === 413 ? 413 : 400);
  };
  const dropped = (reason: string) => {
    logger.info({ siteId: input.siteId, sectionId, reason }, "Form post dropped");
    return sent();
  };

  const body = await readBody(c.req.raw);
  if (!body.ok) return failed(body.status, false);
  const { values } = body;
  if (values.get(HONEYPOT)?.trim()) return dropped("honeypot");
  const binding = { siteId: input.siteId, sectionId };
  const timing = checkFormToken(
    input.settings.signingSecret,
    values.get(TIMESTAMP),
    binding,
    input.now,
  );
  if (timing === "invalid") return failed(400, false);
  if (timing === "too_fast") return dropped("too_fast");

  const fields: Record<string, string> = {};
  for (const [name, value] of values)
    if (name !== HONEYPOT && name !== TIMESTAMP && name !== TURNSTILE) fields[name] = value;
  const ip = clientIp(c, input.settings.trustedProxies, input.settings.clientIpHeader);
  const userAgent = c.req.header("user-agent")?.slice(0, USER_AGENT_LENGTH);
  const turnstileToken = values.get(TURNSTILE);
  const result = await input.settings.api.submit({
    siteId: input.siteId,
    snapshotId: input.snapshotId,
    sectionId,
    pagePath,
    fields,
    hostname: input.hostname,
    ...(ip && { ip }),
    ...(userAgent && { userAgent }),
    ...(turnstileToken && { turnstileToken }),
    ...(locale && { locale }),
  });
  if (result.ok) return sent();
  logger.info({ siteId: input.siteId, sectionId, reason: result.reason }, "Form post refused");
  const status = {
    invalid: 422,
    captcha_failed: 400,
    rate_limited: 429,
    unavailable: 502,
  } as const satisfies Record<typeof result.reason, number>;
  return failed(status[result.reason], true);
}
