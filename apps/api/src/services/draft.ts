import {
  and,
  asc,
  collectionItems,
  collections,
  customSections,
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
  siteDocumentSchema,
  validateSiteDocument,
} from "@forge/schema";
import { authorizeSite, type SiteRow } from "../auth/authorize";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import {
  type CustomSectionBundles,
  osloDate,
  PREVIEW_RENDER_BUDGET_MS,
  renderCustomSections,
} from "./custom-render";
import { type DbOrTx, isUuid, type Tx } from "./db";
import type { ServiceDeps } from "./deps";
import type { RenderMode } from "./sandbox";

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
    .select({
      slug: customSections.slug,
      name: customSections.name,
      fields: customSections.fields,
      css: customSections.css,
    })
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
    customSections: customRows.map(({ css, ...def }) => (css === null ? def : { ...def, css })),
  };
}

export type DraftResult = { document: SiteDocument; issues: Issue[]; valid: boolean };

/** What a draft is built from: the assembled document and the bundles of the custom sections it uses. */
type DraftSource = { assembled: SiteDocument; bundles: CustomSectionBundles };

async function readDraftSource(db: DbOrTx, site: SiteRow): Promise<DraftSource> {
  const assembled = await assembleDraft(db, site);
  const used = new Set(
    assembled.pages.flatMap((page) =>
      page.sections.flatMap((section) =>
        typeof section.type === "string" && section.type.startsWith("custom:")
          ? [section.type.slice("custom:".length)]
          : [],
      ),
    ),
  );
  const rows =
    used.size === 0
      ? []
      : await db
          .select({
            slug: customSections.slug,
            compiled: customSections.compiled,
            status: customSections.status,
          })
          .from(customSections)
          .where(and(eq(customSections.siteId, site.id), inArray(customSections.slug, [...used])));
  return {
    assembled,
    bundles: new Map(rows.map((row) => [row.slug, row.status === "ready" ? row.compiled : null])),
  };
}

type RenderDeps = Pick<ServiceDeps, "clock" | "customSections">;

/**
 * The draft as a publish would store it: assembled, validated (defaults filled in when
 * valid) and with custom sections rendered in `mode`. An invalid draft comes back as
 * assembled, with its issues; a custom section that cannot be rendered is an issue, and
 * so is a completed document that breaks the site document schema. A preview renders
 * within the runtime's preview budget.
 */
async function completeDraft(
  deps: RenderDeps,
  source: DraftSource,
  mode: RenderMode,
): Promise<DraftResult> {
  const result = validateSiteDocument(source.assembled);
  const runtime = deps.customSections;
  const { document, issues: renderIssues } = await renderCustomSections(
    runtime,
    result.ok ? result.document : source.assembled,
    source.bundles,
    {
      mode,
      today: osloDate(deps.clock.now()),
      ...(mode === "preview" && {
        budgetMs: runtime.previewBudgetMs ?? PREVIEW_RENDER_BUDGET_MS,
      }),
    },
  );
  const issues = [...result.issues, ...renderIssues];
  if (issues.length === 0 && document.rendered) {
    const completed = siteDocumentSchema.safeParse(document);
    if (!completed.success)
      issues.push(
        ...completed.error.issues.map(
          (issue): Issue => ({
            path: issue.path.map((key) => (typeof key === "number" ? key : String(key))),
            code: issue.path[0] === "rendered" ? "document_too_large" : "invalid_document",
            message: issue.message,
          }),
        ),
      );
  }
  return { document, issues, valid: issues.length === 0 };
}

/** The draft as a publish would store it, with its issues, for checking a site before publishing. */
export async function getDraft(
  deps: Pick<ServiceDeps, "db" | "clock" | "customSections">,
  principal: Principal,
  siteId: string,
): Promise<DraftResult & { siteId: string; draftRevision: number }> {
  await authorizeSite(deps.db, principal, siteId, "read");
  return readDraft(deps, siteId, "published");
}

/**
 * The draft read in one snapshot of the database, so a concurrent write cannot half
 * appear in it, with the `draftRevision` it was read at. Its custom sections are
 * rendered after the read, in `mode`, without holding a transaction or a lock.
 */
export async function readDraft(
  deps: Pick<ServiceDeps, "db" | "clock" | "customSections">,
  siteId: string,
  mode: RenderMode,
): Promise<DraftResult & { siteId: string; draftRevision: number }> {
  const { site, source } = await deps.db.transaction(
    async (tx) => {
      const [site] = await tx.select().from(sites).where(eq(sites.id, siteId));
      if (!site) throw new AppError("not_found", "Site not found");
      return { site, source: await readDraftSource(tx, site) };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  const draft = await completeDraft(deps, source, mode);
  return { siteId: site.id, draftRevision: site.draftRevision, ...draft };
}
