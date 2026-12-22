import { and, asc, domains, eq, isNotNull, ne, sites } from "@forge/db";
import type { Logger } from "../../logger";
import type { ServiceDeps } from "../deps";
import { discardBody, fetchPublicUrl, type UrlFetchTransport } from "../media/fetch-url";

/**
 * Whether the domains of the live sites bring visitors to them. A domain is `active` once its
 * ownership is proven, which says nothing of its routing record, its certificate or the proxy
 * in front, so each one is fetched the way a visitor and a search engine do.
 */

const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;
const MAX_BODY_BYTES = 64 * 1024;

export type HealthDeps = Pick<ServiceDeps, "db" | "clock"> & {
  logger: Logger;
  transport: UrlFetchTransport;
  allowPrivate: boolean;
};

async function readText(body: AsyncIterable<unknown>): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    chunks.push(Buffer.from(chunk as Uint8Array));
    size += chunks.at(-1)?.length ?? 0;
    if (size > MAX_BODY_BYTES) break;
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Why `https://<hostname>` does not bring visitors to the site, or null when it does. The
 * `robots.txt` of a live site names the sitemap on its canonical host, which must be one of
 * `hostnames`, the site's own: another website, a parking page or a site search engines are
 * kept out of does not.
 */
async function problemOf(
  deps: HealthDeps,
  hostname: string,
  hostnames: ReadonlySet<string>,
): Promise<string | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const { url, response } = await fetchPublicUrl(
      `https://${hostname}/robots.txt`,
      deps.transport,
      { extraPorts: [], allowPrivate: deps.allowPrivate, maxRedirects: MAX_REDIRECTS },
      signal,
      { "user-agent": "WebForge-DomainCheck/1", accept: "text/plain" },
    );
    try {
      const text = await readText(response.body);
      const own = hostnames.has(url.hostname);
      return own && text.includes(`Sitemap: https://${url.hostname}/sitemap.xml`)
        ? null
        : "other_site";
    } finally {
      discardBody(response.body);
    }
  } catch (error) {
    const status = (error as { details?: { status?: unknown } } | null)?.details?.status;
    return typeof status === "number" ? `http_${status}` : "no_answer";
  }
}

/**
 * Fetches every active domain of the live, published sites and stores since when, and why, one
 * does not bring visitors to its site.
 */
export async function checkDomainHealth(
  deps: HealthDeps,
): Promise<{ checked: number; unreachable: number }> {
  const rows = await deps.db
    .select({ domain: domains })
    .from(domains)
    .innerJoin(sites, eq(sites.id, domains.siteId))
    .where(
      and(
        eq(domains.status, "active"),
        isNotNull(sites.liveAt),
        ne(sites.status, "archived"),
        isNotNull(sites.publishedSnapshotId),
      ),
    )
    .orderBy(asc(domains.createdAt));
  const hostnames = new Map<string, Set<string>>();
  for (const { domain } of rows)
    hostnames.set(domain.siteId, (hostnames.get(domain.siteId) ?? new Set()).add(domain.hostname));
  let unreachable = 0;
  for (const { domain } of rows) {
    const reason = await problemOf(
      deps,
      domain.hostname,
      hostnames.get(domain.siteId) ?? new Set(),
    );
    if (reason) unreachable++;
    if (reason === domain.unreachableReason) continue;
    await deps.db
      .update(domains)
      .set({
        unreachableReason: reason,
        unreachableSince: reason ? (domain.unreachableSince ?? deps.clock.now()) : null,
      })
      .where(eq(domains.id, domain.id));
    deps.logger.warn(
      { siteId: domain.siteId, hostname: domain.hostname, reason },
      reason ? "A domain does not bring visitors to its site" : "A domain works again",
    );
  }
  return { checked: rows.length, unreachable };
}
