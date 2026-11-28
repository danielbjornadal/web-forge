import {
  and,
  asc,
  collectionItems,
  collections,
  customSections,
  type Database,
  eq,
  inArray,
  type Media,
  media,
  pages,
  sites,
  sql,
} from "@forge/db";
import {
  type Collection,
  type CollectionItem,
  type Issue,
  type MediaRef,
  type Page,
  type Section,
  type SiteDocument,
  validateSiteDocument,
} from "@forge/schema";
import { authorizeSite, type SiteRow } from "../auth/authorize";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import { type DbOrTx, isUuid, type Tx } from "./db";
import type { ServiceDeps } from "./deps";

/**
 * Marks a draft change: increments the site's `draft_revision` and returns it.
 * Every draft write calls it first in its transaction, so writes to one site take
 * the site row's lock in the same order and a publish sees a consistent draft.
 */
export async function touchDraft(tx: Tx, siteId: string): Promise<number> {
  const [row] = await tx
    .update(sites)
    .set({ draftRevision: sql`${sites.draftRevision} + 1` })
    .where(eq(sites.id, siteId))
    .returning({ draftRevision: sites.draftRevision });
  if (!row) throw new AppError("not_found", "Site not found");
  return row.draftRevision;
}

/** Every `mediaId` string anywhere in `value`. */
function collectMediaIds(value: unknown, into: Set<string>): Set<string> {
  if (Array.isArray(value)) for (const item of value) collectMediaIds(item, into);
  else if (value && typeof value === "object")
    for (const [key, child] of Object.entries(value)) {
      if (key === "mediaId" && typeof child === "string") into.add(child);
      else collectMediaIds(child, into);
    }
  return into;
}

/** The media item as a site document carries it, with what the renderer needs to deliver it. */
export function mediaRef(row: Media): MediaRef {
  return {
    id: row.id,
    kind: row.kind,
    mime: row.mime,
    ...(row.width !== null && { width: row.width }),
    ...(row.height !== null && { height: row.height }),
    ...(row.alt !== null && { alt: row.alt }),
    ...(row.originalFilename !== null && { filename: row.originalFilename }),
    byteSize: row.byteSize,
    storageKey: row.storageKey,
    variants: row.variants,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * The draft of a site as a site document, unvalidated: settings, pages by position,
 * collections and their items, the media the draft refers to and the custom section types.
 * Whatever the rows hold, it returns a document; `validateSiteDocument` reports what is wrong.
 */
export async function assembleDraft(db: DbOrTx, site: SiteRow): Promise<SiteDocument> {
  const pageRows = await db
    .select()
    .from(pages)
    .where(eq(pages.siteId, site.id))
    .orderBy(asc(pages.position), asc(pages.path));
  const collectionRows = await db
    .select()
    .from(collections)
    .where(eq(collections.siteId, site.id))
    .orderBy(asc(collections.createdAt), asc(collections.slug));
  const itemRows =
    collectionRows.length === 0
      ? []
      : await db
          .select()
          .from(collectionItems)
          .where(
            inArray(
              collectionItems.collectionId,
              collectionRows.map((c) => c.id),
            ),
          )
          .orderBy(asc(collectionItems.position), asc(collectionItems.createdAt));
  const customRows = await db
    .select({ slug: customSections.slug, name: customSections.name, fields: customSections.fields })
    .from(customSections)
    .where(eq(customSections.siteId, site.id))
    .orderBy(asc(customSections.slug));

  const documentPages: Page[] = pageRows.map((row) => {
    const doc = asRecord(row.doc);
    return {
      ...doc,
      id: row.id,
      path: row.path,
      title: row.title,
      sections: (Array.isArray(doc.sections) ? doc.sections : []) as Section[],
    } as Page;
  });
  const collectionOrder = new Map(collectionRows.map((c, index) => [c.id, index]));
  const items: CollectionItem[] = itemRows
    .toSorted(
      (a, b) =>
        (collectionOrder.get(a.collectionId) ?? 0) - (collectionOrder.get(b.collectionId) ?? 0),
    )
    .map((row) => ({ id: row.id, collectionId: row.collectionId, data: asRecord(row.data) }));
  const documentCollections: Collection[] = collectionRows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    fields: row.fields,
  }));

  const settings = site.settings;
  const mediaIds = collectMediaIds([settings, documentPages, items], new Set());
  const ids = [...mediaIds].filter(isUuid);
  const mediaRows =
    ids.length === 0
      ? []
      : await db
          .select()
          .from(media)
          .where(and(eq(media.siteId, site.id), inArray(media.id, ids)))
          .orderBy(asc(media.createdAt), asc(media.id));

  return {
    site: settings,
    pages: documentPages,
    collections: documentCollections,
    items,
    media: mediaRows.map(mediaRef),
    customSections: customRows,
  };
}

/**
 * Renders the site's custom sections into the document. Custom sections are not
 * rendered yet, so the document is returned as it is.
 */
export async function renderCustomSections(document: SiteDocument): Promise<SiteDocument> {
  return document;
}

export type DraftResult = { document: SiteDocument; issues: Issue[]; valid: boolean };

/**
 * The draft as a publish would store it: assembled, validated (defaults filled in
 * when valid) and with custom sections rendered. An invalid draft comes back as
 * assembled, with its issues.
 */
export async function buildDraft(db: DbOrTx, site: SiteRow): Promise<DraftResult> {
  const assembled = await assembleDraft(db, site);
  const result = validateSiteDocument(assembled);
  const document = await renderCustomSections(result.ok ? result.document : assembled);
  return { document, issues: result.issues, valid: result.ok };
}

/** The assembled draft with its issues, for checking a site before publishing. */
export async function getDraft(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
): Promise<DraftResult & { siteId: string; draftRevision: number }> {
  await authorizeSite(deps.db, principal, siteId, "read");
  return readDraft(deps.db, siteId);
}

/** The draft read in one snapshot of the database, so a concurrent write cannot half appear in it. */
export async function readDraft(
  db: Database,
  siteId: string,
): Promise<DraftResult & { siteId: string; draftRevision: number }> {
  return db.transaction(
    async (tx) => {
      const [site] = await tx.select().from(sites).where(eq(sites.id, siteId));
      if (!site) throw new AppError("not_found", "Site not found");
      const draft = await buildDraft(tx, site);
      return { siteId: site.id, draftRevision: site.draftRevision, ...draft };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
