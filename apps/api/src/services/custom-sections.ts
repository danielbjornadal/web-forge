import {
  and,
  asc,
  type CustomSection,
  customSections,
  dataSources,
  eq,
  inArray,
  pages,
  sql,
} from "@forge/db";
import {
  customSectionDefSchema,
  type DataValue,
  type Issue,
  MAX_DATA_SOURCES,
  type Section,
  slugSchema,
} from "@forge/schema";
import { z } from "zod";
import { authorizeSite } from "../auth/authorize";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import { recordAudit } from "./audit";
import { parseFields, sectionIssues } from "./content-rules";
import { DATA_READ_WAIT_MS } from "./data/values";
import { type DbOrTx, pgErrorCode, UNIQUE_VIOLATION } from "./db";
import type { ServiceDeps } from "./deps";
import { touchDraft } from "./draft";
import type { SandboxDiagnostic } from "./sandbox";

/** The largest source the sandbox compiles, in UTF-8 bytes. */
export const MAX_CUSTOM_SECTION_SOURCE_BYTES = 64 * 1024;

export type CustomSectionSummary = {
  id: string;
  slug: string;
  /** The section type pages use: `custom:<slug>`. */
  type: string;
  name: string;
  fields: CustomSection["fields"];
  /** The data sources the section reads with `useData`, by slug. */
  dataSources: string[];
  status: CustomSection["status"];
  revision: number;
  createdAt: string;
  updatedAt: string;
};

/** A section of a page that uses a custom section type. */
export type CustomSectionUsage = { pageId: string; pagePath: string; sectionId: string };

export type CustomSectionView = CustomSectionSummary & {
  source: string;
  usages: CustomSectionUsage[];
};

/** A section of the type whose props break the saved fields. */
export type InstanceIssues = CustomSectionUsage & { issues: Issue[] };

export type SavedCustomSection = {
  customSection: CustomSectionSummary;
  /** The `Props` type the sandbox generated from the fields. */
  propsType: string;
  /** The length of the HTML of the sandbox's test render with sample props. */
  sampleHtmlLength: number;
  /** What the sanitizer removed from the test render, and other remarks of the compile. */
  warnings: SandboxDiagnostic[];
  /** Sections of the type that no longer validate against the saved fields. */
  instanceIssues: InstanceIssues[];
};

function summary(row: CustomSection): CustomSectionSummary {
  return {
    id: row.id,
    slug: row.slug,
    type: `custom:${row.slug}`,
    name: row.name,
    fields: row.fields,
    dataSources: row.dataSources,
    status: row.status,
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const notFound = () => new AppError("not_found", "Custom section not found");

const invalidSection = (diagnostics: SandboxDiagnostic[]) =>
  new AppError("invalid_custom_section", "The custom section does not compile", { diagnostics });

async function findRow(
  db: DbOrTx,
  siteId: string,
  slug: string,
  lock = false,
): Promise<CustomSection | undefined> {
  const query = db
    .select()
    .from(customSections)
    .where(and(eq(customSections.siteId, siteId), eq(customSections.slug, slug)));
  const [row] = lock ? await query.for("update") : await query;
  return row;
}

/** Refuses a save whose `revision` does not match: a new slug takes none, an existing one its current revision. */
function checkRevision(row: CustomSection | undefined, revision: number | undefined): void {
  if (!row) {
    if (revision !== undefined) throw notFound();
    return;
  }
  if (revision !== row.revision)
    throw new AppError(
      "revision_conflict",
      revision === undefined
        ? `The site has a custom section ${row.slug}; send its revision to replace it`
        : "The custom section changed since it was read",
      { currentRevision: row.revision },
    );
}

/** The sections of the site's pages that use `custom:<slug>`, in page order. */
async function instancesOf(
  db: DbOrTx,
  siteId: string,
  slug: string,
): Promise<Array<CustomSectionUsage & { section: Section }>> {
  const type = `custom:${slug}`;
  const rows = await db
    .select({ id: pages.id, path: pages.path, doc: pages.doc })
    .from(pages)
    .where(and(eq(pages.siteId, siteId), sql`${pages.doc}::text like ${`%"${type}"%`}`))
    .orderBy(asc(pages.position), asc(pages.path));
  return rows.flatMap((row) =>
    (row.doc.sections ?? [])
      .filter((section) => section.type === type)
      .map((section) => ({ pageId: row.id, pagePath: row.path, sectionId: section.id, section })),
  );
}

const usage = ({ pageId, pagePath, sectionId }: CustomSectionUsage): CustomSectionUsage => ({
  pageId,
  pagePath,
  sectionId,
});

export async function listCustomSections(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
): Promise<CustomSectionSummary[]> {
  await authorizeSite(deps.db, principal, siteId, "read");
  const rows = await deps.db
    .select()
    .from(customSections)
    .where(eq(customSections.siteId, siteId))
    .orderBy(asc(customSections.slug));
  return rows.map(summary);
}

/** One custom section with its source and the sections that use it. */
export async function getCustomSection(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  slug: string,
): Promise<CustomSectionView> {
  await authorizeSite(deps.db, principal, siteId, "read");
  const row = await findRow(deps.db, siteId, slug);
  if (!row) throw notFound();
  const usages = await instancesOf(deps.db, siteId, slug);
  return { ...summary(row), source: row.source, usages: usages.map(usage) };
}

export const saveCustomSectionInputSchema = z.strictObject({
  slug: slugSchema,
  name: customSectionDefSchema.shape.name,
  /** A field list, validated like a collection's. */
  fields: z.unknown(),
  /** One TSX file with a default-exported component. */
  source: z.string().min(1),
  /** The data sources of the site the section reads with `useData`, by slug. */
  dataSources: z.array(slugSchema).max(MAX_DATA_SOURCES).default([]),
  /** The revision being replaced; absent when creating the section. */
  revision: z.number().int().positive().optional(),
});

/**
 * Creates or replaces a custom section: compiles the source with the sandbox and
 * stores the source, fields, data sources, bundle and CSS. The test render runs with the
 * current values of the data sources; a slug the site has no data source for is refused
 * with `validation_failed`. Source the sandbox refuses answers
 * `invalid_custom_section` with its diagnostics. Sections of the type whose props
 * break new fields are returned as `instanceIssues` and reported by the draft; the
 * save goes ahead.
 */
export async function saveCustomSection(
  deps: Pick<ServiceDeps, "db" | "customSections" | "data" | "limits">,
  principal: Principal,
  siteId: string,
  input: z.input<typeof saveCustomSectionInputSchema>,
): Promise<SavedCustomSection> {
  const data = saveCustomSectionInputSchema.parse(input);
  const fields = parseFields(data.fields);
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  deps.limits?.take(principal, "custom_section");
  const sandbox = deps.customSections.sandbox;
  if (!sandbox)
    throw new AppError(
      "sandbox_not_configured",
      "Custom sections need the sandbox, and the API has none configured",
    );
  const bytes = Buffer.byteLength(data.source, "utf8");
  if (bytes > MAX_CUSTOM_SECTION_SOURCE_BYTES)
    throw invalidSection([
      {
        stage: "size",
        message: `The source is ${bytes} bytes; at most ${MAX_CUSTOM_SECTION_SOURCE_BYTES} are allowed`,
      },
    ]);
  checkRevision(await findRow(deps.db, siteId, data.slug), data.revision);
  const sourceSlugs = [...new Set(data.dataSources)];
  const sourceValues = await dataValues(deps, site.workspaceId, siteId, sourceSlugs);

  const compiled = await sandbox.compile({
    slug: data.slug,
    source: data.source,
    fields,
    ...(sourceSlugs.length > 0 && { data: sourceValues }),
  });
  if (!compiled.ok) throw invalidSection(compiled.diagnostics);

  const values = {
    name: data.name,
    fields,
    source: data.source,
    dataSources: sourceSlugs,
    compiled: compiled.bundle,
    css: compiled.css,
    status: "ready" as const,
  };
  try {
    return await deps.db.transaction(async (tx) => {
      await touchDraft(tx, siteId);
      const current = await findRow(tx, siteId, data.slug, true);
      checkRevision(current, data.revision);
      const [row] = current
        ? await tx
            .update(customSections)
            .set({ ...values, revision: current.revision + 1 })
            .where(eq(customSections.id, current.id))
            .returning()
        : await tx
            .insert(customSections)
            .values({ siteId, slug: data.slug, ...values })
            .returning();
      if (!row) throw new Error("Save returned no row");
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId,
        action: current ? "custom_section.update" : "custom_section.create",
        details: { customSectionId: row.id, slug: row.slug, revision: row.revision },
      });
      const instanceIssues: InstanceIssues[] = [];
      for (const instance of await instancesOf(tx, siteId, row.slug)) {
        const issues = await sectionIssues(tx, siteId, instance.section);
        if (issues.length > 0) instanceIssues.push({ ...usage(instance), issues });
      }
      return {
        customSection: summary(row),
        propsType: compiled.propsType,
        sampleHtmlLength: compiled.sampleHtml.length,
        warnings: compiled.warnings,
        instanceIssues,
      };
    });
  } catch (error) {
    if (pgErrorCode(error) === UNIQUE_VIOLATION)
      throw new AppError("revision_conflict", "The custom section was created meanwhile", {
        currentRevision: 1,
      });
    throw error;
  }
}

/**
 * The current values of the site's data sources with the slugs, fetched when due. A slug the
 * site has no data source for is refused; a source without a value is left out.
 */
async function dataValues(
  deps: Pick<ServiceDeps, "db" | "data">,
  owner: string,
  siteId: string,
  slugs: string[],
): Promise<Record<string, DataValue>> {
  if (slugs.length === 0) return {};
  const rows = await deps.db
    .select()
    .from(dataSources)
    .where(and(eq(dataSources.siteId, siteId), inArray(dataSources.slug, slugs)));
  const known = new Set(rows.map((row) => row.slug));
  const unknown = slugs.flatMap((slug, index) => (known.has(slug) ? [] : [{ slug, index }]));
  if (unknown.length > 0)
    throw new AppError(
      "validation_failed",
      "The site has no data source with these slugs",
      unknown.map(({ slug, index }) => ({
        path: ["dataSources", String(index)],
        message: `No data source ${slug}`,
      })),
    );
  const reads = await Promise.all(
    rows.map((row) =>
      deps.data.read(row.url, row.refreshSeconds, { owner, waitMs: DATA_READ_WAIT_MS }),
    ),
  );
  const values: Record<string, DataValue> = {};
  rows.forEach((row, index) => {
    const value = reads[index]?.value;
    if (value) values[row.slug] = value;
  });
  return values;
}

/** Deletes a custom section; refused with `custom_section_in_use` while a page uses it. */
export async function deleteCustomSection(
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
    const usages = await instancesOf(tx, siteId, slug);
    if (usages.length > 0)
      throw new AppError("custom_section_in_use", "Pages still use this custom section", {
        usages: usages.map(usage),
      });
    await tx.delete(customSections).where(eq(customSections.id, row.id));
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId,
      action: "custom_section.delete",
      details: { customSectionId: row.id, slug: row.slug },
    });
  });
}
