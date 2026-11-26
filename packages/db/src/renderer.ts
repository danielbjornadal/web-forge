import type { SiteDocument } from "@forge/schema";
import { and, eq } from "drizzle-orm";
import type { Database } from "./client";
import { domains, sites, snapshots } from "./schema";

/**
 * Every query the renderer runs. The renderer's database role is granted
 * SELECT on exactly these tables and columns, and nothing else:
 *
 * - `sites`: id, slug, status, preview_token, published_snapshot_id
 * - `domains`: site_id, hostname, kind, status, is_primary
 * - `snapshots`: id, site_id, document
 *
 * A new query here must stay within that list, or the grant must grow with it.
 */
export const rendererGrants = {
  sites: ["id", "slug", "status", "preview_token", "published_snapshot_id"],
  domains: ["site_id", "hostname", "kind", "status", "is_primary"],
  snapshots: ["id", "site_id", "document"],
} as const;

const siteColumns = {
  id: sites.id,
  slug: sites.slug,
  status: sites.status,
  previewToken: sites.previewToken,
  publishedSnapshotId: sites.publishedSnapshotId,
};

export type RendererSite = {
  id: string;
  slug: string;
  status: "draft" | "claimed" | "archived";
  previewToken: string;
  publishedSnapshotId: string | null;
};

/** The site an active domain points to, with the domain's kind. */
export async function findSiteByHostname(
  db: Database,
  hostname: string,
): Promise<{ site: RendererSite; kind: "preview" | "custom"; isPrimary: boolean } | null> {
  const [row] = await db
    .select({ site: siteColumns, kind: domains.kind, isPrimary: domains.isPrimary })
    .from(domains)
    .innerJoin(sites, eq(sites.id, domains.siteId))
    .where(and(eq(domains.hostname, hostname.toLowerCase()), eq(domains.status, "active")))
    .limit(1);
  return row ?? null;
}

export async function findSiteBySlug(db: Database, slug: string): Promise<RendererSite | null> {
  const [row] = await db.select(siteColumns).from(sites).where(eq(sites.slug, slug)).limit(1);
  return row ?? null;
}

/** The site's current status and published snapshot, by id. */
export async function findSiteById(db: Database, id: string): Promise<RendererSite | null> {
  const [row] = await db.select(siteColumns).from(sites).where(eq(sites.id, id)).limit(1);
  return row ?? null;
}

export async function findSiteByPreviewToken(
  db: Database,
  token: string,
): Promise<RendererSite | null> {
  const [row] = await db
    .select(siteColumns)
    .from(sites)
    .where(eq(sites.previewToken, token))
    .limit(1);
  return row ?? null;
}

/** The hostname of the site's active primary domain, for redirecting other hostnames to it. */
export async function findPrimaryHostname(db: Database, siteId: string): Promise<string | null> {
  const [row] = await db
    .select({ hostname: domains.hostname })
    .from(domains)
    .where(
      and(eq(domains.siteId, siteId), eq(domains.isPrimary, true), eq(domains.status, "active")),
    )
    .limit(1);
  return row?.hostname ?? null;
}

/** The document of one of the site's snapshots; null when the snapshot belongs to another site. */
export async function loadSnapshotDocument(
  db: Database,
  siteId: string,
  snapshotId: string,
): Promise<SiteDocument | null> {
  const [row] = await db
    .select({ document: snapshots.document })
    .from(snapshots)
    .where(and(eq(snapshots.siteId, siteId), eq(snapshots.id, snapshotId)))
    .limit(1);
  return row?.document ?? null;
}
