import {
  and,
  asc,
  count,
  customSections,
  type DataSource,
  dataSources,
  eq,
  pages,
  sql,
} from "@forge/db";
import {
  collectReferences,
  type DataPath,
  type DataValue,
  DEFAULT_REFRESH_SECONDS,
  dataSourceDefSchema,
  type Fields,
  fieldsSchema,
  isSectionType,
  listDataPaths,
  MAX_DATA_SOURCES,
  sectionTypes,
  slugSchema,
} from "@forge/schema";
import { z } from "zod";
import { authorizeSite } from "../auth/authorize";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import { recordAudit } from "./audit";
import type { DataFetchError, DataFetcher } from "./data/fetcher";
import { type DbOrTx, pgErrorCode, UNIQUE_VIOLATION } from "./db";
import type { ServiceDeps } from "./deps";
import { touchDraft } from "./draft";

export type DataSourceView = {
  id: string;
  slug: string;
  name: string;
  url: string;
  refreshSeconds: number;
  revision: number;
  /** When the value in force was fetched; null when the source has none yet. */
  fetchedAt: string | null;
  /** Why the last fetch failed; null after a good one. */
  error: DataFetchError | null;
  createdAt: string;
  updatedAt: string;
};

/** What shows a data source: page sections bound to it and custom section types that read it. */
export type DataSourceUsages = {
  sections: { pageId: string; pagePath: string; sectionId: string }[];
  customSections: string[];
};

export type DataSourceDetail = DataSourceView & {
  /** The source's value; null when it has none yet. */
  value: unknown;
  /** The values a `dataRef` field can point to, with their type and an example. */
  fields: DataPath[];
  usages: DataSourceUsages;
};

const notFound = () => new AppError("not_found", "Data source not found");

function view(row: DataSource, fetcher: DataFetcher): DataSourceView {
  const known = fetcher.peek(row.url);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    url: row.url,
    refreshSeconds: row.refreshSeconds,
    revision: row.revision,
    fetchedAt: known.value?.fetchedAt ?? null,
    error: known.error ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function findRow(
  db: DbOrTx,
  siteId: string,
  slug: string,
  lock = false,
): Promise<DataSource | undefined> {
  const query = db
    .select()
    .from(dataSources)
    .where(and(eq(dataSources.siteId, siteId), eq(dataSources.slug, slug)));
  const [row] = lock ? await query.for("update") : await query;
  return row;
}

async function usagesOf(db: DbOrTx, siteId: string, slug: string): Promise<DataSourceUsages> {
  const customRows = await db
    .select({
      slug: customSections.slug,
      fields: customSections.fields,
      dataSources: customSections.dataSources,
    })
    .from(customSections)
    .where(eq(customSections.siteId, siteId))
    .orderBy(asc(customSections.slug));
  const customFields = new Map<string, Fields>(
    customRows.map((r) => [`custom:${r.slug}`, r.fields]),
  );
  const pageRows = await db
    .select({ id: pages.id, path: pages.path, doc: pages.doc })
    .from(pages)
    .where(and(eq(pages.siteId, siteId), sql`${pages.doc}::text like ${`%"${slug}"%`}`))
    .orderBy(asc(pages.position), asc(pages.path));
  const sections: DataSourceUsages["sections"] = [];
  for (const page of pageRows)
    for (const section of page.doc.sections ?? []) {
      const fields = isSectionType(section.type)
        ? sectionTypes[section.type].fields
        : customFields.get(section.type);
      if (!fields) continue;
      const parsed = fieldsSchema(fields).safeParse(section.props);
      if (!parsed.success) continue;
      const references = collectReferences(fields, parsed.data as Record<string, unknown>);
      if (references.some((r) => r.kind === "dataSource" && r.id === slug))
        sections.push({ pageId: page.id, pagePath: page.path, sectionId: section.id });
    }
  return {
    sections,
    customSections: customRows.filter((r) => r.dataSources.includes(slug)).map((r) => r.slug),
  };
}

async function detail(
  deps: Pick<ServiceDeps, "db" | "data">,
  row: DataSource,
  read: { value?: DataValue; error?: DataFetchError },
): Promise<DataSourceDetail> {
  return {
    ...view(row, deps.data),
    fetchedAt: read.value?.fetchedAt ?? null,
    error: read.error ?? null,
    value: read.value?.value ?? null,
    fields: read.value ? listDataPaths(read.value.value) : [],
    usages: await usagesOf(deps.db, row.siteId, row.slug),
  };
}

export async function listDataSources(
  deps: Pick<ServiceDeps, "db" | "data">,
  principal: Principal,
  siteId: string,
): Promise<DataSourceView[]> {
  await authorizeSite(deps.db, principal, siteId, "read");
  const rows = await deps.db
    .select()
    .from(dataSources)
    .where(eq(dataSources.siteId, siteId))
    .orderBy(asc(dataSources.slug));
  return rows.map((row) => view(row, deps.data));
}

/** One data source with its current value (fetched when due), its fields and what uses it. */
export async function getDataSource(
  deps: Pick<ServiceDeps, "db" | "data">,
  principal: Principal,
  siteId: string,
  slug: string,
): Promise<DataSourceDetail> {
  const site = await authorizeSite(deps.db, principal, siteId, "read");
  const row = await findRow(deps.db, siteId, slug);
  if (!row) throw notFound();
  return detail(
    deps,
    row,
    await deps.data.read(row.url, row.refreshSeconds, { owner: site.workspaceId }),
  );
}

/** Fetches a data source now, whatever its interval. */
export async function refreshDataSource(
  deps: Pick<ServiceDeps, "db" | "data" | "limits">,
  principal: Principal,
  siteId: string,
  slug: string,
): Promise<DataSourceDetail> {
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  deps.limits?.take(principal, "data_refresh");
  const row = await findRow(deps.db, siteId, slug);
  if (!row) throw notFound();
  return detail(
    deps,
    row,
    await deps.data.read(row.url, row.refreshSeconds, { force: true, owner: site.workspaceId }),
  );
}

export const saveDataSourceInputSchema = z.strictObject({
  slug: slugSchema,
  name: dataSourceDefSchema.shape.name,
  url: dataSourceDefSchema.shape.url,
  refreshSeconds: dataSourceDefSchema.shape.refreshSeconds.default(DEFAULT_REFRESH_SECONDS),
  /** The revision being replaced; absent when creating the source. */
  revision: z.number().int().positive().optional(),
});

function checkRevision(row: DataSource | undefined, revision: number | undefined): void {
  if (!row) {
    if (revision !== undefined) throw notFound();
    return;
  }
  if (revision !== row.revision)
    throw new AppError(
      "revision_conflict",
      revision === undefined
        ? `The site has a data source ${row.slug}; send its revision to replace it`
        : "The data source changed since it was read",
      { currentRevision: row.revision },
    );
}

/**
 * Creates or replaces a data source. The address is fetched first: one that is not
 * allowed (`url_not_allowed`) or cannot be read as JSON (`fetch_failed`) is refused, with
 * `details.reason`. Sections bound to the source show its new value from then on.
 */
export async function saveDataSource(
  deps: Pick<ServiceDeps, "db" | "data" | "limits">,
  principal: Principal,
  siteId: string,
  input: z.input<typeof saveDataSourceInputSchema>,
): Promise<DataSourceDetail> {
  const data = saveDataSourceInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  deps.limits?.take(principal, "data_refresh");
  checkRevision(await findRow(deps.db, siteId, data.slug), data.revision);
  const read = await deps.data.read(data.url, data.refreshSeconds, {
    force: true,
    owner: site.workspaceId,
  });
  if (read.error)
    throw new AppError(read.error.code, read.error.message, { reason: read.error.reason });

  const values = { name: data.name, url: data.url, refreshSeconds: data.refreshSeconds };
  try {
    const row = await deps.db.transaction(async (tx) => {
      await touchDraft(tx, siteId);
      const current = await findRow(tx, siteId, data.slug, true);
      checkRevision(current, data.revision);
      if (!current) {
        const [existing] = await tx
          .select({ n: count() })
          .from(dataSources)
          .where(eq(dataSources.siteId, siteId));
        if ((existing?.n ?? 0) >= MAX_DATA_SOURCES)
          throw new AppError("conflict", `A site has at most ${MAX_DATA_SOURCES} data sources`, {
            reason: "too_many_data_sources",
            max: MAX_DATA_SOURCES,
          });
      }
      const [saved] = current
        ? await tx
            .update(dataSources)
            .set({ ...values, revision: current.revision + 1 })
            .where(eq(dataSources.id, current.id))
            .returning()
        : await tx
            .insert(dataSources)
            .values({ siteId, slug: data.slug, ...values })
            .returning();
      if (!saved) throw new Error("Save returned no row");
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId,
        action: current ? "data_source.update" : "data_source.create",
        details: { dataSourceId: saved.id, slug: saved.slug, revision: saved.revision },
      });
      return saved;
    });
    return detail(deps, row, read);
  } catch (error) {
    if (pgErrorCode(error) !== UNIQUE_VIOLATION) throw error;
    const current = await findRow(deps.db, siteId, data.slug);
    throw new AppError("revision_conflict", "The data source was created meanwhile", {
      currentRevision: current?.revision ?? 1,
    });
  }
}

/** Deletes a data source. Sections still bound to it become `dangling_data_ref` issues of the draft. */
export async function deleteDataSource(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  slug: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  await deps.db.transaction(async (tx) => {
    await touchDraft(tx, siteId);
    const row = await findRow(tx, siteId, slug, true);
    if (!row) throw notFound();
    await tx.delete(dataSources).where(eq(dataSources.id, row.id));
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId,
      action: "data_source.delete",
      details: { dataSourceId: row.id, slug: row.slug },
    });
  });
}
