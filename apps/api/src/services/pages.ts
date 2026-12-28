import { and, asc, eq, gt, gte, max, type PageRow, pages, sql } from "@forge/db";
import {
  type Issue,
  type PageDoc,
  pagePathSchema,
  pageSchema,
  type Section,
  sectionIdSchema,
} from "@forge/schema";
import { z } from "zod";
import { authorizeSite } from "../auth/authorize";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import { recordAudit } from "./audit";
import { newSectionSchema, sectionIssues, throwIfIssues } from "./content-rules";
import { isUuid, pgErrorCode, type Tx, UNIQUE_VIOLATION } from "./db";
import type { ServiceDeps } from "./deps";
import { touchDraft } from "./draft";
import { countPages, requireRoom } from "./entitlements";
import { newSectionId } from "./ids";

export type PageView = {
  id: string;
  path: string;
  title: string;
  description?: string;
  noindex?: boolean;
  position: number;
  /** Send it back with the next change to this page; a different current revision is a conflict. */
  revision: number;
  sections: Section[];
  updatedAt: string;
};

export type PageSummary = Omit<PageView, "sections"> & {
  sections: { id: string; type: string; variant?: string }[];
};

/** The page's doc column, with a section list even when the stored doc lacks one. */
export function pageDoc(row: PageRow): PageDoc {
  const doc = (row.doc && typeof row.doc === "object" ? row.doc : {}) as Partial<PageDoc>;
  return { ...doc, sections: Array.isArray(doc.sections) ? doc.sections : [] };
}

export function pageView(row: PageRow): PageView {
  const doc = pageDoc(row);
  return {
    id: row.id,
    path: row.path,
    title: row.title,
    ...(doc.description !== undefined && { description: doc.description }),
    ...(doc.noindex !== undefined && { noindex: doc.noindex }),
    position: row.position,
    revision: row.revision,
    sections: doc.sections,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function pageSummary(row: PageRow): PageSummary {
  const view = pageView(row);
  return {
    ...view,
    sections: view.sections.map((s) => ({
      id: s.id,
      type: s.type,
      ...(s.variant !== undefined && { variant: s.variant }),
    })),
  };
}

const pageNotFound = () => new AppError("not_found", "Page not found");

export async function listPages(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
): Promise<PageSummary[]> {
  await authorizeSite(deps.db, principal, siteId, "read");
  const rows = await deps.db
    .select()
    .from(pages)
    .where(eq(pages.siteId, siteId))
    .orderBy(asc(pages.position), asc(pages.path));
  return rows.map(pageSummary);
}

export async function getPage(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  pageId: string,
): Promise<PageView> {
  await authorizeSite(deps.db, principal, siteId, "read");
  if (!isUuid(pageId)) throw pageNotFound();
  const [row] = await deps.db
    .select()
    .from(pages)
    .where(and(eq(pages.siteId, siteId), eq(pages.id, pageId)));
  if (!row) throw pageNotFound();
  return pageView(row);
}

/**
 * Validates new sections and gives each an id: `ids[index]` when given, a new one
 * otherwise. Issue paths start at `prefix(index)`.
 */
async function prepareSections(
  tx: Tx,
  siteId: string,
  input: unknown[],
  prefix: (index: number) => (string | number)[],
  ids: readonly (string | undefined)[] = [],
): Promise<Section[]> {
  const issues: Issue[] = [];
  const sections: Section[] = [];
  for (const [index, raw] of input.entries()) {
    const section = newSectionSchema.parse(raw);
    issues.push(...(await sectionIssues(tx, siteId, section, prefix(index))));
    sections.push({
      id: ids[index] ?? newSectionId(),
      type: section.type,
      ...(section.variant !== undefined && { variant: section.variant }),
      props: section.props,
    });
  }
  throwIfIssues(issues, "A section is invalid");
  return sections;
}

const pathTaken = (path: string) =>
  new AppError("conflict", `The site has a page at ${path}`, { field: "path" });

export const createPageInputSchema = z.strictObject({
  path: pagePathSchema,
  title: pageSchema.shape.title,
  description: pageSchema.shape.description,
  noindex: pageSchema.shape.noindex,
  /** Sections without ids; the server gives each one. */
  sections: z.array(z.unknown()).max(100).default([]),
  /** Where the page goes in the site's page order; at the end when absent. */
  position: z.number().int().nonnegative().optional(),
});

export type CreatePageInput = z.input<typeof createPageInputSchema>;

export async function createPage(
  deps: Pick<ServiceDeps, "db" | "plans">,
  principal: Principal,
  siteId: string,
  input: CreatePageInput,
): Promise<PageView> {
  const data = createPageInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  try {
    return await deps.db.transaction(async (tx) => {
      await touchDraft(tx, siteId);
      const sections = await prepareSections(tx, siteId, data.sections, (i) => ["sections", i]);
      const [last] = await tx
        .select({ value: max(pages.position) })
        .from(pages)
        .where(eq(pages.siteId, siteId));
      const end = (last?.value ?? -1) + 1;
      const position = Math.min(data.position ?? end, end);
      if (position < end)
        await tx
          .update(pages)
          .set({ position: sql`${pages.position} + 1` })
          .where(and(eq(pages.siteId, siteId), gte(pages.position, position)));
      const doc: PageDoc = {
        ...(data.description !== undefined && { description: data.description }),
        ...(data.noindex !== undefined && { noindex: data.noindex }),
        sections,
      };
      const [row] = await tx
        .insert(pages)
        .values({ siteId, path: data.path, title: data.title, doc, position })
        .returning();
      if (!row) throw new Error("Insert returned no row");
      await requireRoom(deps.plans, site, "pages", () => countPages(tx, siteId));
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId,
        action: "page.create",
        details: { pageId: row.id, sections: sections.length },
      });
      return pageView(row);
    });
  } catch (error) {
    if (pgErrorCode(error) === UNIQUE_VIOLATION) throw pathTaken(data.path);
    throw error;
  }
}

/**
 * Runs a change to one page in a transaction: checks the revision the writer read,
 * lets `change` compute the new doc and columns, stores them with the next revision
 * and records the audit entry.
 */
async function changePage<R>(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  pageId: string,
  revision: number,
  action: string,
  change: (
    row: PageRow,
    doc: PageDoc,
    tx: Tx,
  ) => Promise<{
    doc: PageDoc;
    columns?: { path?: string; title?: string };
    details: Record<string, unknown>;
    result: R;
  }>,
): Promise<{ page: PageView } & R> {
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  if (!isUuid(pageId)) throw pageNotFound();
  let path: string | undefined;
  try {
    return await deps.db.transaction(async (tx) => {
      await touchDraft(tx, siteId);
      const [row] = await tx
        .select()
        .from(pages)
        .where(and(eq(pages.siteId, siteId), eq(pages.id, pageId)))
        .for("update");
      if (!row) throw pageNotFound();
      if (row.revision !== revision)
        throw new AppError("revision_conflict", "The page changed since it was read", {
          currentRevision: row.revision,
        });
      const changed = await change(row, pageDoc(row), tx);
      path = changed.columns?.path;
      const [updated] = await tx
        .update(pages)
        .set({ doc: changed.doc, ...changed.columns, revision: row.revision + 1 })
        .where(eq(pages.id, row.id))
        .returning();
      if (!updated) throw pageNotFound();
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId,
        action,
        details: { pageId, ...changed.details },
      });
      return { page: pageView(updated), ...changed.result };
    });
  } catch (error) {
    if (path !== undefined && pgErrorCode(error) === UNIQUE_VIOLATION) throw pathTaken(path);
    throw error;
  }
}

const revision = z.number().int().positive();

export const updatePageInputSchema = z.strictObject({
  revision,
  path: pagePathSchema.optional(),
  title: pageSchema.shape.title.optional(),
  /** `null` removes it. */
  description: z.string().max(300).nullable().optional(),
  noindex: z.boolean().nullable().optional(),
});

export type UpdatePageInput = z.input<typeof updatePageInputSchema>;

export async function updatePage(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  pageId: string,
  input: UpdatePageInput,
): Promise<PageView> {
  const data = updatePageInputSchema.parse(input);
  const { page } = await changePage(
    deps,
    principal,
    siteId,
    pageId,
    data.revision,
    "page.update",
    async (row, doc) => {
      if (data.path !== undefined && data.path !== row.path && row.path === "/")
        throw new AppError("validation_failed", "The home page keeps the path /", [
          { path: ["path"], message: "The home page keeps the path /" },
        ]);
      const next: PageDoc = { ...doc };
      for (const key of ["description", "noindex"] as const) {
        const value = data[key];
        if (value === null) delete next[key];
        else if (value !== undefined) (next as Record<string, unknown>)[key] = value;
      }
      return {
        doc: next,
        columns: {
          ...(data.path !== undefined && { path: data.path }),
          ...(data.title !== undefined && { title: data.title }),
        },
        details: { fields: Object.keys(data).filter((k) => k !== "revision") },
        result: {},
      };
    },
  );
  return page;
}

/** Deletes a page; the home page stays. */
export async function deletePage(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  pageId: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  if (!isUuid(pageId)) throw pageNotFound();
  await deps.db.transaction(async (tx) => {
    await touchDraft(tx, siteId);
    const [row] = await tx
      .select({ path: pages.path, position: pages.position })
      .from(pages)
      .where(and(eq(pages.siteId, siteId), eq(pages.id, pageId)))
      .for("update");
    if (!row) throw pageNotFound();
    if (row.path === "/") throw new AppError("conflict", "The home page cannot be deleted");
    await tx.delete(pages).where(eq(pages.id, pageId));
    await tx
      .update(pages)
      .set({ position: sql`${pages.position} - 1` })
      .where(and(eq(pages.siteId, siteId), gt(pages.position, row.position)));
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId,
      action: "page.delete",
      details: { pageId },
    });
  });
}

export const reorderPagesInputSchema = z.strictObject({
  /** Every page id of the site, in the new order. */
  pageIds: z.array(z.string()).min(1).max(500),
});

export async function reorderPages(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  input: z.input<typeof reorderPagesInputSchema>,
): Promise<PageSummary[]> {
  const data = reorderPagesInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  return deps.db.transaction(async (tx) => {
    await touchDraft(tx, siteId);
    const rows = await tx.select().from(pages).where(eq(pages.siteId, siteId)).for("update");
    const known = new Set(rows.map((r) => r.id));
    const given = new Set(data.pageIds);
    if (
      given.size !== data.pageIds.length ||
      given.size !== known.size ||
      ![...given].every((id) => known.has(id))
    )
      throw new AppError("validation_failed", "pageIds must list every page of the site once", [
        { path: ["pageIds"], message: `The site has ${known.size} pages` },
      ]);
    const updated: PageRow[] = [];
    for (const [position, id] of data.pageIds.entries()) {
      const [row] = await tx.update(pages).set({ position }).where(eq(pages.id, id)).returning();
      if (row) updated.push(row);
    }
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId,
      action: "pages.reorder",
      details: { pageIds: data.pageIds },
    });
    return updated.map(pageSummary);
  });
}

// Sections

function sectionIndex(doc: PageDoc, sectionId: string): number {
  const index = doc.sections.findIndex((s) => s.id === sectionId);
  if (index < 0) throw new AppError("not_found", "Section not found");
  return index;
}

export const addSectionInputSchema = z.strictObject({
  revision,
  /** Position among the page's sections; at the end when absent. */
  index: z.number().int().nonnegative().optional(),
  section: newSectionSchema,
});

export type AddSectionInput = z.input<typeof addSectionInputSchema>;

export async function addSection(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  pageId: string,
  input: AddSectionInput,
): Promise<{ page: PageView; sectionId: string }> {
  const data = addSectionInputSchema.parse(input);
  return changePage(
    deps,
    principal,
    siteId,
    pageId,
    data.revision,
    "section.add",
    async (_row, doc, tx) => {
      if (doc.sections.length >= 100)
        throw new AppError("conflict", "A page holds at most 100 sections");
      const [section] = await prepareSections(tx, siteId, [data.section], () => ["section"]);
      if (!section) throw new Error("No section prepared");
      const sections = [...doc.sections];
      sections.splice(Math.min(data.index ?? sections.length, sections.length), 0, section);
      return {
        doc: { ...doc, sections },
        details: { sectionId: section.id, type: section.type },
        result: { sectionId: section.id },
      };
    },
  );
}

export const updateSectionInputSchema = z
  .strictObject({
    revision,
    /** The new props: all of them (`replace`), or the top-level ones to change (`merge`, `null` removes one). */
    props: z.record(z.string(), z.unknown()).optional(),
    mode: z.enum(["replace", "merge"]).default("replace"),
    /** A variant of the section type; `null` returns to the type's default. */
    variant: z.string().max(40).nullable().optional(),
  })
  .refine((d) => d.props !== undefined || d.variant !== undefined, {
    message: "Send props, variant or both",
  });

export type UpdateSectionInput = z.input<typeof updateSectionInputSchema>;

/** Changes a section's props, its variant or both; the result is validated against its type. */
export async function updateSection(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  pageId: string,
  sectionId: string,
  input: UpdateSectionInput,
): Promise<{ page: PageView; sectionId: string }> {
  const data = updateSectionInputSchema.parse(input);
  return changePage(
    deps,
    principal,
    siteId,
    pageId,
    data.revision,
    "section.update",
    async (_row, doc, tx) => {
      const index = sectionIndex(doc, sectionId);
      const current = doc.sections[index] as Section;
      let props = current.props;
      if (data.props !== undefined) {
        if (data.mode === "replace") props = data.props;
        else {
          props = { ...current.props };
          for (const [key, value] of Object.entries(data.props)) {
            if (value === null) delete props[key];
            else props[key] = value;
          }
        }
      }
      const next: Section = { id: current.id, type: current.type, props };
      const variant = data.variant === undefined ? current.variant : (data.variant ?? undefined);
      if (variant !== undefined) next.variant = variant;
      throwIfIssues(await sectionIssues(tx, siteId, next, []));
      const sections = doc.sections.with(index, next);
      return {
        doc: { ...doc, sections },
        details: {
          sectionId,
          props: data.props !== undefined,
          variant: data.variant !== undefined,
        },
        result: { sectionId },
      };
    },
  );
}

export const moveSectionInputSchema = z.strictObject({
  revision,
  /** The section's index after the move. */
  toIndex: z.number().int().nonnegative(),
});

export async function moveSection(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  pageId: string,
  sectionId: string,
  input: z.input<typeof moveSectionInputSchema>,
): Promise<{ page: PageView; sectionId: string }> {
  const data = moveSectionInputSchema.parse(input);
  return changePage(
    deps,
    principal,
    siteId,
    pageId,
    data.revision,
    "section.move",
    async (_row, doc) => {
      const from = sectionIndex(doc, sectionId);
      const sections = [...doc.sections];
      const [section] = sections.splice(from, 1);
      const to = Math.min(data.toIndex, sections.length);
      sections.splice(to, 0, section as Section);
      return { doc: { ...doc, sections }, details: { sectionId, from, to }, result: { sectionId } };
    },
  );
}

export const sectionRevisionInputSchema = z.strictObject({ revision });

/** Copies a section, with a new id, to just after it. */
export async function duplicateSection(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  pageId: string,
  sectionId: string,
  input: z.input<typeof sectionRevisionInputSchema>,
): Promise<{ page: PageView; sectionId: string }> {
  const data = sectionRevisionInputSchema.parse(input);
  return changePage(
    deps,
    principal,
    siteId,
    pageId,
    data.revision,
    "section.duplicate",
    async (_row, doc) => {
      if (doc.sections.length >= 100)
        throw new AppError("conflict", "A page holds at most 100 sections");
      const index = sectionIndex(doc, sectionId);
      const copy: Section = {
        ...structuredClone(doc.sections[index] as Section),
        id: newSectionId(),
      };
      const sections = doc.sections.toSpliced(index + 1, 0, copy);
      return {
        doc: { ...doc, sections },
        details: { sectionId, copyId: copy.id },
        result: { sectionId: copy.id },
      };
    },
  );
}

export const setPageSectionsInputSchema = z.strictObject({
  revision,
  /**
   * The page's whole section list, in order. A section may name the `id` of a section the
   * page has, to keep that id; every other section gets a new one.
   */
  sections: z.array(newSectionSchema.extend({ id: sectionIdSchema.optional() })).max(100),
});

export type SetPageSectionsInput = z.input<typeof setPageSectionsInputSchema>;

/** Replaces the page's sections; every section is validated, with issue paths at `sections.<index>`. */
export async function setPageSections(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  pageId: string,
  input: SetPageSectionsInput,
): Promise<{ page: PageView; sectionIds: string[] }> {
  const data = setPageSectionsInputSchema.parse(input);
  return changePage(
    deps,
    principal,
    siteId,
    pageId,
    data.revision,
    "page.set_sections",
    async (_row, doc, tx) => {
      const current = new Set(doc.sections.map((s) => s.id));
      const used = new Set<string>();
      const ids = data.sections.map(({ id }) => {
        if (id === undefined || !current.has(id) || used.has(id)) return undefined;
        used.add(id);
        return id;
      });
      const sections = await prepareSections(
        tx,
        siteId,
        data.sections.map(({ id: _, ...section }) => section),
        (i) => ["sections", i],
        ids,
      );
      return {
        doc: { ...doc, sections },
        details: { sections: sections.length, kept: used.size },
        result: { sectionIds: sections.map((s) => s.id) },
      };
    },
  );
}

export async function removeSection(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  pageId: string,
  sectionId: string,
  input: z.input<typeof sectionRevisionInputSchema>,
): Promise<{ page: PageView; sectionId: string }> {
  const data = sectionRevisionInputSchema.parse(input);
  return changePage(
    deps,
    principal,
    siteId,
    pageId,
    data.revision,
    "section.remove",
    async (_row, doc) => {
      const index = sectionIndex(doc, sectionId);
      return {
        doc: { ...doc, sections: doc.sections.toSpliced(index, 1) },
        details: { sectionId },
        result: { sectionId },
      };
    },
  );
}
