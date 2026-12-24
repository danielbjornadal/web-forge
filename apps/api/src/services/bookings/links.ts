import { createHmac, timingSafeEqual } from "node:crypto";
import { and, type Booking, domains, eq, type Site, siteHostLabel, snapshots } from "@forge/db";
import { bookingPagePath } from "@forge/schema";
import { type DbOrTx, isUuid } from "../db";
import type { BookingSettings } from "../deps";

export type LinkSettings = Pick<BookingSettings, "sitesBaseUrl" | "linkSecret">;

/**
 * The links customers see and cancel their booking with, and give feedback on it: `<site><page>#booking=<token>`,
 * where the token is the booking's id and an HMAC of it. Nothing about the link is stored,
 * so every e-mail about a booking carries the same link, and it works until the booking is
 * deleted or the key changes. The token sits in the address fragment, which browsers do not
 * send to servers.
 */

function signature(secret: string, bookingId: string): string {
  return createHmac("sha256", secret).update(`booking:${bookingId}`).digest("base64url");
}

export function bookingLinkToken(secret: string, bookingId: string): string {
  return `${bookingId}.${signature(secret, bookingId)}`;
}

/** The booking id a token names, when its signature holds. */
export function bookingIdOfToken(secret: string, token: string): string | null {
  const match = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match?.[1] || !match[2] || !isUuid(match[1])) return null;
  const expected = Buffer.from(signature(secret, match[1]));
  const given = Buffer.from(match[2]);
  return expected.length === given.length && timingSafeEqual(expected, given) ? match[1] : null;
}

/** Where the site is served: its active primary domain, else its hostname under the sites domain. */
async function siteOrigin(db: DbOrTx, site: Site, sitesBaseUrl: string): Promise<string> {
  const [primary] = await db
    .select({ hostname: domains.hostname })
    .from(domains)
    .where(
      and(eq(domains.siteId, site.id), eq(domains.isPrimary, true), eq(domains.status, "active")),
    )
    .limit(1);
  if (primary) return `https://${primary.hostname}`;
  const base = new URL(sitesBaseUrl);
  return `${base.protocol}//${siteHostLabel(site)}.${base.host}`;
}

/**
 * The link to the booking: on the page it was booked on while that has a booking section, else
 * on the first page of the published site with one. None when the site has no such page.
 */
export async function manageUrl(
  db: DbOrTx,
  settings: LinkSettings,
  site: Site,
  booking: Pick<Booking, "id" | "pagePath">,
): Promise<string | undefined> {
  if (!site.publishedSnapshotId) return undefined;
  const [snapshot] = await db
    .select({ document: snapshots.document })
    .from(snapshots)
    .where(eq(snapshots.id, site.publishedSnapshotId))
    .limit(1);
  const path = snapshot && bookingPagePath(snapshot.document, booking.pagePath);
  if (!path) return undefined;
  const origin = await siteOrigin(db, site, settings.sitesBaseUrl);
  return `${origin}${path}#booking=${bookingLinkToken(settings.linkSecret, booking.id)}`;
}
