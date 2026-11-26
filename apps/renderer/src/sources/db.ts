import type { Database } from "@forge/db";
import {
  findPrimaryHostname,
  findSiteByHostname,
  findSiteById,
  findSiteByPreviewToken,
  findSiteBySlug,
  loadSnapshotDocument,
} from "@forge/db/renderer";
import type { SiteDocument } from "@forge/schema";
import { SizedLruCache, TtlCache } from "../cache";
import type { DocumentSource, HostResolver, ResolvedHost } from "../sources";

/** A preview token: 32 characters of lowercase base32, as `newPreviewToken` makes them. */
const previewTokenLabel = /^[a-z2-7]{32}$/;
const slugLabel = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * How long a hostname without an active domain is remembered: a new domain takes
 * effect, and a primary domain changes, after at most this long.
 */
const HOST_TTL_MS = 5_000;

type HostMapping = { siteId: string; via: Exclude<ResolvedHost["via"], "domain"> };

/** The queries the resolver runs; tests replace them. */
export type HostQueries = {
  findSiteByHostname: typeof findSiteByHostname;
  findSiteById: typeof findSiteById;
  findSiteByPreviewToken: typeof findSiteByPreviewToken;
  findSiteBySlug: typeof findSiteBySlug;
  findPrimaryHostname: typeof findPrimaryHostname;
};

const dbQueries: HostQueries = {
  findSiteByHostname,
  findSiteById,
  findSiteByPreviewToken,
  findSiteBySlug,
  findPrimaryHostname,
};

/**
 * Resolves a hostname in order: an active domain, `<preview token>.<sitesDomain>`,
 * and, when `slugHosts` is set (development), `<slug>.<sitesDomain>`. A domain is
 * looked up on every request, so a domain removed or moved to another site stops
 * serving the old one at once; for the other hostnames only the site id is cached.
 * The site's status and published snapshot are read on every request, so a publish or
 * an archive shows on the next one.
 */
export function createDbHostResolver(
  db: Database,
  options: { sitesDomain: string; slugHosts: boolean },
  queries: HostQueries = dbQueries,
): HostResolver {
  const hosts = new TtlCache<HostMapping | null>(HOST_TTL_MS, 10_000);
  const primaries = new TtlCache<string | null>(HOST_TTL_MS, 10_000);
  const suffix = `.${options.sitesDomain}`;
  const {
    findSiteByHostname,
    findSiteById,
    findSiteByPreviewToken,
    findSiteBySlug,
    findPrimaryHostname,
  } = queries;

  async function lookup(hostname: string): Promise<ResolvedHost | null> {
    const domain = await findSiteByHostname(db, hostname);
    if (domain) return { site: domain.site, via: "domain" };
    if (!hostname.endsWith(suffix)) return null;
    const label = hostname.slice(0, -suffix.length);
    if (previewTokenLabel.test(label)) {
      const site = await findSiteByPreviewToken(db, label);
      if (site) return { site, via: "preview-token" };
    }
    if (options.slugHosts && slugLabel.test(label)) {
      const site = await findSiteBySlug(db, label);
      if (site) return { site, via: "slug" };
    }
    return null;
  }

  return {
    async resolve(hostname) {
      const cached = hosts.get(hostname);
      if (cached === null) return null;
      if (cached) {
        const site = await findSiteById(db, cached.siteId);
        if (site) return { site, via: cached.via };
      }
      const resolved = await lookup(hostname);
      if (!resolved) hosts.set(hostname, null);
      else if (resolved.via !== "domain")
        hosts.set(hostname, { siteId: resolved.site.id, via: resolved.via });
      return resolved;
    },
    async primaryHostname(siteId) {
      const cached = primaries.get(siteId);
      if (cached !== undefined) return cached;
      const hostname = await findPrimaryHostname(db, siteId);
      primaries.set(siteId, hostname);
      return hostname;
    },
  };
}

/**
 * Published documents from the database, cached by snapshot id: snapshots never
 * change, so an entry stays valid until the cache needs its room.
 */
export function createDbDocuments(
  db: Database,
  options: { cacheBytes: number },
): Pick<DocumentSource, "published"> {
  const cache = new SizedLruCache<SiteDocument>(options.cacheBytes);
  const loading = new Map<string, Promise<SiteDocument | null>>();

  return {
    async published(site) {
      const snapshotId = site.publishedSnapshotId;
      if (!snapshotId) return null;
      const key = `${site.id}/${snapshotId}`;
      const cached = cache.get(key);
      if (cached) return cached;
      let pending = loading.get(key);
      if (!pending) {
        pending = loadSnapshotDocument(db, site.id, snapshotId).then((document) => {
          if (document) cache.set(key, document, JSON.stringify(document).length);
          return document;
        });
        pending.finally(() => loading.delete(key)).catch(() => {});
        loading.set(key, pending);
      }
      return pending;
    },
  };
}
