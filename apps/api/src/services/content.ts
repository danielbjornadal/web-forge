import { and, eq, snapshots } from "@forge/db";
import {
  type Collection,
  type CollectionItem,
  type SiteDocument,
  siteLanguages,
  siteLocales,
  translateDocument,
} from "@forge/schema";
import { authorizeContentRead } from "../auth/authorize";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import type { ServiceDeps } from "./deps";
import { ifNoneMatchMatches } from "./etag";

/** The entity tag of a published snapshot: its id, quoted, with the language asked for when one was. */
export function snapshotEtag(snapshotId: string, locale?: string): string {
  return locale ? `"${snapshotId}.${locale}"` : `"${snapshotId}"`;
}

export type PublishedDocument =
  | { notModified: false; snapshotId: string; etag: string; number: number; document: SiteDocument }
  /** The caller's `If-None-Match` names the published snapshot; the document was not loaded. */
  | { notModified: true; snapshotId: string; etag: string };

export type ContentOptions = {
  ifNoneMatch?: string | undefined;
  /** The language to answer in: the main one or a further language the published site shows. */
  locale?: string | undefined;
};

const notPublished = () => new AppError("not_found", "The site is not published");
const noSuchLanguage = () =>
  new AppError("not_found", "The published site is not shown in that language");

/**
 * The published site document. `not_found` when the site has never been published.
 * With `ifNoneMatch` (an `If-None-Match` header) naming the published snapshot, answers
 * `notModified` without loading the document. With `locale`, the document translated to
 * that language (`not_found` for a language the published site does not show).
 */
export async function getPublishedDocument(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  options: ContentOptions = {},
): Promise<PublishedDocument> {
  const site = await authorizeContentRead(deps.db, principal, siteId);
  const snapshotId = site.publishedSnapshotId;
  if (!snapshotId) throw notPublished();
  const { locale } = options;
  if (locale !== undefined && !(siteLocales as string[]).includes(locale)) throw noSuchLanguage();
  const etag = snapshotEtag(snapshotId, locale);
  if (ifNoneMatchMatches(options.ifNoneMatch, etag)) return { notModified: true, snapshotId, etag };
  const [row] = await deps.db
    .select({ id: snapshots.id, number: snapshots.number, document: snapshots.document })
    .from(snapshots)
    .where(and(eq(snapshots.siteId, site.id), eq(snapshots.id, snapshotId)));
  if (!row) throw notPublished();
  let document = row.document;
  if (locale !== undefined && locale !== document.site.locale) {
    const further = siteLanguages(document, "published").find((l) => l === locale);
    if (!further) throw noSuchLanguage();
    document = translateDocument(document, further);
  }
  return { notModified: false, snapshotId: row.id, etag, number: row.number, document };
}

export type PublishedCollection =
  | {
      notModified: false;
      snapshotId: string;
      etag: string;
      collection: Collection;
      items: CollectionItem[];
    }
  | { notModified: true; snapshotId: string; etag: string };

/** One collection of the published document with its items, in order; `options` as above. */
export async function getPublishedCollection(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  slug: string,
  options: ContentOptions = {},
): Promise<PublishedCollection> {
  const published = await getPublishedDocument(deps, principal, siteId, options);
  if (published.notModified) return published;
  const { snapshotId, etag, document } = published;
  const collection = document.collections.find((c) => c.slug === slug);
  if (!collection) throw new AppError("not_found", "The published site has no such collection");
  const items = document.items.filter((item) => item.collectionId === collection.id);
  return { notModified: false, snapshotId, etag, collection, items };
}
