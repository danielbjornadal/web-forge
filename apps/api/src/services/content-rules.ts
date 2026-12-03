import {
  and,
  collections,
  customSections,
  dataSources,
  eq,
  inArray,
  media,
  pages,
} from "@forge/db";
import {
  collectReferences,
  type Fields,
  type FieldsDescriptor,
  fieldsDescriptorSchema,
  fieldsSchema,
  type Issue,
  type IssueCode,
  type IssuePath,
  isSectionType,
  type Reference,
  sectionPropsSchema,
  sectionSchema,
  sectionTypes,
} from "@forge/schema";
import { z } from "zod";
import { AppError } from "../errors";
import { type DbOrTx, isUuid } from "./db";

/** A section as a writer sends it; the server gives it its id. */
export const newSectionSchema = z.strictObject({
  type: sectionSchema.shape.type,
  variant: sectionSchema.shape.variant,
  props: sectionSchema.shape.props.default({}),
});

export type NewSection = z.input<typeof newSectionSchema>;

export type { Issue };

function zodIssues(error: z.ZodError, code: IssueCode, prefix: IssuePath): Issue[] {
  return error.issues.map((issue) => ({
    path: [...prefix, ...issue.path.map((key) => (typeof key === "number" ? key : String(key)))],
    code,
    message: issue.message,
  }));
}

/** Parses a field list of a collection or a custom section; issues are reported under `fields`. */
export function parseFields(input: unknown): FieldsDescriptor {
  const parsed = fieldsDescriptorSchema.safeParse(input);
  if (parsed.success) return parsed.data;
  throw new AppError(
    "validation_failed",
    "The field list is invalid",
    parsed.error.issues.map((issue) => ({
      path: ["fields", ...issue.path.map(String)],
      message: issue.message,
    })),
  );
}

/** Throws `invalid_props` (422) with the issues, when there are any. */
export function throwIfIssues(issues: Issue[], message = "The props are invalid"): void {
  if (issues.length > 0) throw new AppError("invalid_props", message, { issues });
}

const danglingCode = {
  page: "dangling_page_link",
  media: "dangling_media_ref",
  collection: "dangling_collection_ref",
  dataSource: "dangling_data_ref",
} as const;

/** Issues for references to pages, media, collections or data sources that the site does not have. */
export async function referenceIssues(
  db: DbOrTx,
  siteId: string,
  references: Reference[],
): Promise<Issue[]> {
  if (references.length === 0) return [];
  const wanted = {
    page: new Set<string>(),
    media: new Set<string>(),
    collection: new Set<string>(),
    dataSource: new Set<string>(),
  };
  for (const r of references) if (r.kind === "dataSource" || isUuid(r.id)) wanted[r.kind].add(r.id);
  const found = {
    page: new Set<string>(),
    media: new Set<string>(),
    collection: new Set<string>(),
    dataSource: new Set<string>(),
  };
  const tables = { page: pages, media, collection: collections } as const;
  for (const kind of ["page", "media", "collection"] as const) {
    const ids = [...wanted[kind]];
    if (ids.length === 0) continue;
    const table = tables[kind];
    const rows = await db
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.siteId, siteId), inArray(table.id, ids)));
    for (const row of rows) found[kind].add(row.id);
  }
  const slugs = [...wanted.dataSource];
  if (slugs.length > 0) {
    const rows = await db
      .select({ slug: dataSources.slug })
      .from(dataSources)
      .where(and(eq(dataSources.siteId, siteId), inArray(dataSources.slug, slugs)));
    for (const row of rows) found.dataSource.add(row.slug);
  }
  return references
    .filter((r) => !found[r.kind].has(r.id))
    .map((r) => ({
      path: r.path,
      code: danglingCode[r.kind],
      message: `Refers to ${r.kind === "dataSource" ? "data source" : r.kind} ${r.id}, which the site does not have`,
    }));
}

/** The fields of a section type: built-in, or a custom section of the site. Null when unknown. */
export async function sectionFields(
  db: DbOrTx,
  siteId: string,
  type: string,
): Promise<Fields | null> {
  if (isSectionType(type)) return sectionTypes[type].fields;
  if (!type.startsWith("custom:")) return null;
  const [row] = await db
    .select({ fields: customSections.fields })
    .from(customSections)
    .where(and(eq(customSections.siteId, siteId), eq(customSections.slug, type.slice(7))))
    .limit(1);
  return row?.fields ?? null;
}

/**
 * Issues of one section: a known type and variant, props valid for the type's fields,
 * and references to the site's own pages, media and collections. Paths start at `prefix`.
 */
export async function sectionIssues(
  db: DbOrTx,
  siteId: string,
  section: { type: string; variant?: string | undefined; props: Record<string, unknown> },
  prefix: IssuePath = [],
): Promise<Issue[]> {
  const fields = await sectionFields(db, siteId, section.type);
  if (!fields)
    return [
      {
        path: [...prefix, "type"],
        code: "unknown_section_type",
        message: `Unknown section type ${section.type}`,
      },
    ];
  const issues: Issue[] = [];
  if (isSectionType(section.type) && section.variant !== undefined) {
    const variants: readonly { id: string }[] = sectionTypes[section.type].variants;
    if (!variants.some((v) => v.id === section.variant))
      issues.push({
        path: [...prefix, "variant"],
        code: "unknown_variant",
        message: `Section type ${section.type} has the variants ${variants.map((v) => v.id).join(", ")}`,
      });
  }
  const schema = isSectionType(section.type)
    ? sectionPropsSchema(section.type)
    : fieldsSchema(fields);
  const parsed = schema.safeParse(section.props);
  if (!parsed.success)
    return [...issues, ...zodIssues(parsed.error, "invalid_props", [...prefix, "props"])];
  const references = collectReferences(fields, parsed.data as Record<string, unknown>, [
    ...prefix,
    "props",
  ]);
  return [...issues, ...(await referenceIssues(db, siteId, references))];
}

/** Issues of collection item data against the collection's fields, with references checked. */
export async function itemDataIssues(
  db: DbOrTx,
  siteId: string,
  fields: Fields,
  data: unknown,
  prefix: IssuePath = ["data"],
): Promise<Issue[]> {
  const parsed = fieldsSchema(fields).safeParse(data);
  if (!parsed.success) return zodIssues(parsed.error, "invalid_item_data", prefix);
  const references = collectReferences(fields, parsed.data as Record<string, unknown>, prefix);
  return referenceIssues(db, siteId, references);
}
