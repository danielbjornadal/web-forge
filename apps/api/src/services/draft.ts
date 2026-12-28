import {
  and,
  asc,
  collectionItems,
  collections,
  customSections,
  dataSources,
  eq,
  inArray,
  type Media,
  media,
  pages,
  type SQL,
  sites,
  siteTranslations,
  snapshots,
  sql,
} from "@forge/db";
import {
  type Collection,
  type CollectionItem,
  type DataSourceDef,
  type DataValue,
  type Issue,
  type MediaRef,
  type Page,
  planIssues,
  pruneTranslations,
  type Section,
  type SiteDocument,
  type SiteLocale,
  siteDocumentSchema,
  siteLanguages,
  type Translation,
  translateDocument,
  validateSiteDocument,
} from "@forge/schema";
import { authorizeSite, type SiteRow } from "../auth/authorize";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import {
  type CustomSectionBundles,
  osloDate,
  PREVIEW_RENDER_BUDGET_MS,
  readsData,
  renderCustomSections,
} from "./custom-render";
import { type KnownDataValues, readDataValues } from "./data/values";
import { type DbOrTx, isUuid, type Tx } from "./db";
import type { ServiceDeps } from "./deps";
import { entitlementsOf } from "./entitlements";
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
 * collections and their items, the media the draft refers to, the custom section types,
 * the data sources and the stored translations of each further language.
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
      dataSources: customSections.dataSources,
      css: customSections.css,
    })
    .from(customSections)
    .where(eq(customSections.siteId, site.id))
    .orderBy(asc(customSections.slug));
  const sourceRows = await db
    .select({
      slug: dataSources.slug,
      name: dataSources.name,
      url: dataSources.url,
      refreshSeconds: dataSources.refreshSeconds,
    })
    .from(dataSources)
    .where(eq(dataSources.siteId, site.id))
    .orderBy(asc(dataSources.slug));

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

  const locales = siteLanguages({ site: settings }, "preview");
  const translationRows =
    locales.length === 0
      ? []
      : await db
          .select({
            locale: siteTranslations.locale,
            texts: siteTranslations.texts,
            paths: siteTranslations.paths,
          })
          .from(siteTranslations)
          .where(
            and(eq(siteTranslations.siteId, site.id), inArray(siteTranslations.locale, locales)),
          );
  const translations: Partial<Record<SiteLocale, Translation>> = {};
  for (const locale of locales) translations[locale] = { texts: [] };
  for (const row of translationRows)
    translations[row.locale as SiteLocale] = {
      texts: row.texts.map(({ source, value }) => ({ source, value })),
      ...(Object.keys(row.paths).length > 0 && { paths: row.paths }),
    };

  return {
    site: settings,
    pages: documentPages,
    collections: documentCollections,
    items,
    media: mediaRows.map(mediaRef),
    customSections: customRows.map(({ css, dataSources: sources, ...def }) => ({
      ...def,
      ...(sources.length > 0 && { dataSources: sources }),
      ...(css !== null && { css }),
    })),
    ...(sourceRows.length > 0 && { dataSources: sourceRows satisfies DataSourceDef[] }),
    ...(locales.length > 0 && { translations }),
  };
}

export type DraftResult = {
  document: SiteDocument;
  issues: Issue[];
  valid: boolean;
  /** The bundles of the custom section types on its pages that read data sources, by slug. */
  dataBundles: Record<string, string>;
};

/**
 * What a draft is built from: the assembled document, the bundles of the custom sections
 * it uses, and the site's published snapshot, whose data values stand in for a source without one.
 */
type DraftSource = {
  assembled: SiteDocument;
  bundles: CustomSectionBundles;
  workspaceId: string;
  publishedSnapshotId: string | null;
};

/** The data values of a published snapshot by slug, with the address each was read from. */
async function snapshotDataValues(db: DbOrTx, snapshotId: string | null): Promise<KnownDataValues> {
  const known: KnownDataValues = new Map();
  if (!snapshotId) return known;
  const field = (name: string): SQL<unknown> => sql`${snapshots.document} -> ${name}`;
  const [row] = await db
    .select({ sources: field("dataSources"), data: field("data") })
    .from(snapshots)
    .where(eq(snapshots.id, snapshotId));
  const sources = (Array.isArray(row?.sources) ? row.sources : []) as DataSourceDef[];
  const data = (row?.data ?? {}) as Record<string, DataValue>;
  for (const source of sources)
    if (Object.hasOwn(data, source.slug))
      known.set(source.slug, { url: source.url, value: data[source.slug] as DataValue });
  return known;
}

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
    workspaceId: site.workspaceId,
    publishedSnapshotId: site.publishedSnapshotId,
  };
}

type RenderDeps = Pick<ServiceDeps, "db" | "clock" | "customSections" | "data">;

/** The document without the translations of languages the published site does not show. */
function withoutHiddenLanguages(document: SiteDocument): SiteDocument {
  if (!document.translations) return document;
  const live = new Set(siteLanguages(document, "published"));
  const translations = Object.fromEntries(
    Object.entries(document.translations).filter(([locale]) => live.has(locale as SiteLocale)),
  );
  return { ...document, translations };
}

/**
 * Renders the custom sections of each further language from its translated props, and keeps
 * in its translation the HTML that differs from the main language's. A preview renders the
 * languages in what is left of `budgetMs` after the main language; a language it has no time
 * for shows the main language's HTML.
 */
async function renderLanguages(
  runtime: RenderDeps["customSections"],
  document: SiteDocument,
  bundles: CustomSectionBundles,
  options: { mode: RenderMode; today: string; deadline?: number },
): Promise<{ document: SiteDocument; issues: Issue[] }> {
  const translations = document.translations;
  if (!translations || bundles.size === 0) return { document, issues: [] };
  const main = document.rendered ?? {};
  const issues: Issue[] = [];
  const next: Partial<Record<SiteLocale, Translation>> = { ...translations };
  for (const [key, translation] of Object.entries(translations)) {
    const locale = key as SiteLocale;
    const budgetMs =
      options.deadline === undefined ? undefined : options.deadline - performance.now();
    if (budgetMs !== undefined && budgetMs <= 0) break;
    const result = await renderCustomSections(
      runtime,
      translateDocument(document, locale),
      bundles,
      { mode: options.mode, today: options.today, ...(budgetMs !== undefined && { budgetMs }) },
    );
    issues.push(...result.issues.map((issue) => ({ ...issue, locale })));
    const own = Object.fromEntries(
      Object.entries(result.document.rendered ?? {}).filter(([id, html]) => main[id] !== html),
    );
    next[locale] = { ...translation, ...(Object.keys(own).length > 0 && { rendered: own }) };
  }
  return { document: { ...document, translations: next }, issues };
}

/**
 * The draft as a publish would store it: assembled, validated (defaults filled in when
 * valid), with the values of its data sources, the translations it uses (of live languages
 * only when published) and with custom sections rendered in `mode`, in every language.
 * An invalid draft comes back as assembled, with its issues; a data source without a value
 * and a custom section that cannot be rendered are issues, and so is a completed document
 * that breaks the site document schema. A preview renders within the runtime's preview budget.
 */
async function completeDraft(
  deps: RenderDeps,
  source: DraftSource,
  mode: RenderMode,
): Promise<DraftResult> {
  const started = performance.now();
  const assembled =
    mode === "published" ? withoutHiddenLanguages(source.assembled) : source.assembled;
  const result = validateSiteDocument(assembled);
  const runtime = deps.customSections;
  const validated = result.ok
    ? pruneTranslations(result.document, { liveOnly: mode === "published" })
    : assembled;
  const sources = validated.dataSources ?? [];
  const values =
    sources.length > 0
      ? await readDataValues(deps.data, sources, {
          owner: source.workspaceId,
          fallback: () => snapshotDataValues(deps.db, source.publishedSnapshotId),
        })
      : { data: {}, issues: [] };
  const withData = sources.length > 0 ? { ...validated, data: values.data } : validated;
  const today = osloDate(deps.clock.now());
  const budgetMs =
    mode === "preview" ? (runtime.previewBudgetMs ?? PREVIEW_RENDER_BUDGET_MS) : undefined;
  const main = await renderCustomSections(runtime, withData, source.bundles, {
    mode,
    today,
    ...(budgetMs !== undefined && { budgetMs }),
  });
  const { document, issues: languageIssues } = await renderLanguages(
    runtime,
    main.document,
    source.bundles,
    { mode, today, ...(budgetMs !== undefined && { deadline: started + budgetMs }) },
  );
  const issues = [...result.issues, ...values.issues, ...main.issues, ...languageIssues];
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
  const dataBundles: Record<string, string> = {};
  for (const def of document.customSections) {
    const bundle = source.bundles.get(def.slug);
    if (bundle && readsData(def)) dataBundles[def.slug] = bundle;
  }
  return { document, issues, valid: issues.length === 0, dataBundles };
}

/** The draft as a publish would store it, with its issues, for checking a site before publishing. */
export async function getDraft(
  deps: Pick<ServiceDeps, "db" | "clock" | "customSections" | "data" | "plans">,
  principal: Principal,
  siteId: string,
): Promise<DraftResult & { siteId: string; draftRevision: number }> {
  await authorizeSite(deps.db, principal, siteId, "read");
  return readDraft(deps, siteId, "published");
}

/**
 * The draft read in one snapshot of the database, so a concurrent write cannot half
 * appear in it, with the `draftRevision` it was read at. What the site's plan does not hold is
 * an issue. Its custom sections are rendered after the read, in `mode`, without holding a
 * transaction or a lock.
 */
export async function readDraft(
  deps: Pick<ServiceDeps, "db" | "clock" | "customSections" | "data" | "plans">,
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
  const allowed = entitlementsOf(deps.plans, site);
  const issues = [...(allowed ? planIssues(source.assembled, allowed) : []), ...draft.issues];
  return {
    siteId: site.id,
    draftRevision: site.draftRevision,
    ...draft,
    issues,
    valid: issues.length === 0,
  };
}
