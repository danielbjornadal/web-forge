import { createHmac, timingSafeEqual } from "node:crypto";
import {
  type Issue,
  pagePathSchema,
  type Reviews,
  reviewsShown,
  type SiteDocument,
} from "@forge/schema";
import { z } from "zod";
import { authorizeSite } from "../auth/authorize";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import { publishedReviews } from "./bookings/feedback";
import { isUuid } from "./db";
import type { ServiceDeps } from "./deps";
import { readDraft } from "./draft";

/**
 * Preview tokens: `base64url(payload) + "." + base64url(HMAC-SHA256)`, where the payload
 * is the JSON `{ s: siteId, e: expiry in Unix seconds }` and the HMAC is computed over
 * the base64url-encoded payload with PREVIEW_SIGNING_SECRET. Only the API holds the
 * secret; the renderer forwards the token to `GET /v1/preview/document`.
 */

function sign(secret: string, encodedPayload: string): Buffer {
  return createHmac("sha256", secret).update(encodedPayload).digest();
}

export function signPreviewToken(secret: string, siteId: string, expiresAt: Date): string {
  const payload = Buffer.from(
    JSON.stringify({ s: siteId, e: Math.floor(expiresAt.getTime() / 1000) }),
  ).toString("base64url");
  return `${payload}.${sign(secret, payload).toString("base64url")}`;
}

const payloadSchema = z.object({ s: z.string().refine(isUuid), e: z.number().int() });

const invalidToken = () =>
  new AppError("invalid_preview_token", "The preview link is invalid or has expired");

/** The site a preview token is for. Throws `invalid_preview_token` on a bad signature or expiry. */
export function verifyPreviewToken(
  secret: string,
  token: string,
  now: Date,
): { siteId: string; expiresAt: Date } {
  const parts = token.split(".");
  if (parts.length !== 2) throw invalidToken();
  const [payload, signature] = parts as [string, string];
  const expected = Buffer.from(sign(secret, payload).toString("base64url"));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw invalidToken();
  let claims: z.infer<typeof payloadSchema>;
  try {
    claims = payloadSchema.parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
  } catch {
    throw invalidToken();
  }
  if (claims.e * 1000 <= now.getTime()) throw invalidToken();
  return { siteId: claims.s, expiresAt: new Date(claims.e * 1000) };
}

export const createPreviewLinkInputSchema = z.strictObject({
  /** The page to open; the home page when absent. */
  path: pagePathSchema.default("/"),
  ttlSeconds: z.number().int().min(60).max(21_600).default(3600),
});

export type PreviewLink = { token: string; url: string; expiresAt: string };

/**
 * A signed link that shows the current draft of the site through the renderer until it
 * expires. Anyone holding the link sees the draft, so creating one takes `write`.
 */
export async function createPreviewLink(
  deps: Pick<ServiceDeps, "db" | "clock" | "preview" | "limits">,
  principal: Principal,
  siteId: string,
  input: z.input<typeof createPreviewLinkInputSchema>,
): Promise<PreviewLink> {
  const data = createPreviewLinkInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  deps.limits?.take(principal, "preview_link");
  const expiresAt = new Date(
    Math.floor(deps.clock.now().getTime() / 1000) * 1000 + data.ttlSeconds * 1000,
  );
  const token = signPreviewToken(deps.preview.signingSecret, site.id, expiresAt);
  return {
    token,
    url: `${deps.preview.baseUrl}/_preview/${token}${data.path}`,
    expiresAt: expiresAt.toISOString(),
  };
}

/**
 * The draft document a preview token shows, with its issues, the published comments its
 * reviews sections show and its custom sections rendered in preview mode. A custom section
 * that cannot be rendered is an issue. The data sources stay out, and an issue about one says
 * only that it has no value: whoever holds the link sees their values on the pages, not their
 * addresses.
 */
export async function getPreviewDocument(
  deps: Pick<ServiceDeps, "db" | "clock" | "preview" | "customSections" | "data" | "plans">,
  token: string,
): Promise<{ siteId: string; document: SiteDocument; issues: Issue[]; reviews?: Reviews }> {
  const { siteId } = verifyPreviewToken(deps.preview.signingSecret, token, deps.clock.now());
  const draft = await readDraft(deps, siteId, "preview");
  const { dataSources: _, ...document } = draft.document;
  const issues = draft.issues.map((issue) =>
    issue.code === "data_source_unavailable"
      ? { ...issue, message: "A data source has no value" }
      : issue,
  );
  const shown = reviewsShown(draft.document);
  const reviews = shown > 0 && { reviews: await publishedReviews(deps.db, siteId, shown) };
  return { siteId, document, issues, ...reviews };
}
