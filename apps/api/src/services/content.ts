import { and, eq, snapshots } from "@forge/db";
import type { Collection, CollectionItem, SiteDocument } from "@forge/schema";
import { authorizeContentRead } from "../auth/authorize";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import type { ServiceDeps } from "./deps";
import { ifNoneMatchMatches } from "./etag";

/** The entity tag of a published snapshot: its id, quoted. */
export function snapshotEtag(snapshotId: string): string {
  return `"${snapshotId}"`;
}

export type PublishedDocument =
  | { notModified: false; snapshotId: string; number: number; document: SiteDocument }
  /** The caller's `If-None-Match` names the published snapshot; the document was not loaded. */
  | { notModified: true; snapshotId: string };

const notPublished = () => new AppError("not_found", "The site is not published");

/**
 * The published site document. `not_found` when the site has never been published.
 * With `ifNoneMatch` (an `If-None-Match` header) naming the published snapshot, answers
 * `notModified` without loading the document.
 */
export async function getPublishedDocument(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  options: { ifNoneMatch?: string | undefined } = {},
): Promise<PublishedDocument> {
  const site = await authorizeContentRead(deps.db, principal, siteId);
  const snapshotId = site.publishedSnapshotId;
  if (!snapshotId) throw notPublished();
  if (ifNoneMatchMatches(options.ifNoneMatch, snapshotEtag(snapshotId)))
    return { notModified: true, snapshotId };
  const [row] = await deps.db
    .select({ id: snapshots.id, number: snapshots.number, document: snapshots.document })
    .from(snapshots)
    .where(and(eq(snapshots.siteId, site.id), eq(snapshots.id, snapshotId)));
  if (!row) throw notPublished();
  return { notModified: false, snapshotId: row.id, number: row.number, document: row.document };
}

export type PublishedCollection =
  | { notModified: false; snapshotId: string; collection: Collection; items: CollectionItem[] }
  | { notModified: true; snapshotId: string };

/** One collection of the published document with its items, in order; `ifNoneMatch` as above. */
export async function getPublishedCollection(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  slug: string,
  options: { ifNoneMatch?: string | undefined } = {},
): Promise<PublishedCollection> {
  const published = await getPublishedDocument(deps, principal, siteId, options);
  if (published.notModified) return published;
  const { snapshotId, document } = published;
  const collection = document.collections.find((c) => c.slug === slug);
  if (!collection) throw new AppError("not_found", "The published site has no such collection");
  const items = document.items.filter((item) => item.collectionId === collection.id);
  return { notModified: false, snapshotId, collection, items };
}
