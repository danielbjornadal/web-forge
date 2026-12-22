import type { Site } from "./schema";
import { previewHostLabel } from "./tokens";

/**
 * Whether the site is live: open to search engines on its own domain, sending its e-mail and
 * taking bookings. A site that is not live answers on an address that cannot be guessed. An
 * archived site is never live; it keeps `live_at` for when it is restored.
 */
export function isLive(site: Pick<Site, "status" | "liveAt">): boolean {
  return site.liveAt !== null && site.status !== "archived";
}

/** The first label of the site's hostname under the sites domain: its slug when live, `<slug>-<preview token>` otherwise. */
export function siteHostLabel(
  site: Pick<Site, "status" | "liveAt" | "slug" | "previewToken">,
): string {
  return isLive(site) ? site.slug : previewHostLabel(site);
}
