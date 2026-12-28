import type { z } from "zod";
import { type Fields, fieldsSchema } from "./fields";
import { type ContactFormProps, contactPropsIssues } from "./forms";
import { localeInfo, type SiteLocale } from "./locales";
import { collectReferences, type IssuePath, type Reference } from "./references";
import { isSectionType, sectionPropsSchema, sectionTypes } from "./sections";
import { type CollectionItem, type Section, type SiteDocument, siteDocumentSchema } from "./site";
import { siteLanguages, translateDocument } from "./translations";

export type IssueCode =
  /** The document does not have the shape of a site document. */
  | "invalid_document"
  | "duplicate_id"
  | "duplicate_slug"
  | "duplicate_path"
  | "missing_home_page"
  | "unknown_section_type"
  | "unknown_variant"
  | "invalid_props"
  | "unknown_collection"
  | "invalid_item_data"
  | "dangling_page_link"
  | "dangling_media_ref"
  | "dangling_collection_ref"
  /** A section refers to a data source the site does not have. */
  | "dangling_data_ref"
  /** A data source has no value: it could not be fetched yet. */
  | "data_source_unavailable"
  /** A custom section could not be rendered; `reason` holds the sandbox's code. */
  | "custom_render_failed"
  /** The document is larger than a site document may be, such as the rendered custom sections. */
  | "document_too_large"
  /** A further language is listed twice, or is the main language. */
  | "duplicate_language"
  /** A page's path starts with the prefix of one of the site's further languages, such as `/en`. */
  | "language_prefix_taken"
  /** The site's plan leaves this out, or allows fewer of it; `reason` is the module or the limit. */
  | "not_in_plan";

export type Issue = {
  path: IssuePath;
  code: IssueCode;
  message: string;
  /** A machine-readable cause, such as the sandbox's render error code (`runtime_error`) or a plan's module. */
  reason?: string;
  /** The further language the issue is in: its path points into the document translated to it. */
  locale?: SiteLocale;
};

export type SiteDocumentValidation =
  | { ok: true; document: SiteDocument; issues: [] }
  | { ok: false; issues: Issue[] };

function toPath(path: readonly PropertyKey[]): IssuePath {
  return path.map((key) => (typeof key === "number" ? key : String(key)));
}

function zodIssues(error: z.ZodError, code: IssueCode, prefix: IssuePath = []): Issue[] {
  return error.issues.map((issue) => ({
    path: [...prefix, ...toPath(issue.path)],
    code,
    message: issue.message,
  }));
}

/**
 * Validates a site document: its shape, each section's props against its type,
 * unique ids, slugs and paths, a home page, and that every page link, media reference,
 * collection reference and data source reference points to something in the document.
 *
 * The input is left as it is. On success `document` is a parsed copy in which
 * section props and item data have their field defaults filled in.
 */
export function validateSiteDocument(input: unknown): SiteDocumentValidation {
  const parsed = siteDocumentSchema.safeParse(input);
  if (!parsed.success) return { ok: false, issues: zodIssues(parsed.error, "invalid_document") };

  const doc = parsed.data;
  const issues: Issue[] = [];
  const references: Reference[] = [];
  const sectionProps = new Map<Section, Record<string, unknown>>();
  const itemData = new Map<CollectionItem, Record<string, unknown>>();

  const seenValues = new Map<string, Set<string>>();
  /** Reports `value` when `scope` has it already; returns whether it is the first occurrence. */
  const checkUnique = (
    scope: string,
    value: string,
    path: IssuePath,
    code: IssueCode,
    what: string,
  ): boolean => {
    const seen = seenValues.get(scope) ?? new Set<string>();
    seenValues.set(scope, seen);
    if (seen.has(value)) {
      issues.push({ path, code, message: `Duplicate ${what} ${value}` });
      return false;
    }
    seen.add(value);
    return true;
  };

  doc.pages.forEach((page, index) => {
    checkUnique("page", page.id, ["pages", index, "id"], "duplicate_id", "page id");
    checkUnique("path", page.path, ["pages", index, "path"], "duplicate_path", "path");
  });
  if (!doc.pages.some((page) => page.path === "/"))
    issues.push({ path: ["pages"], code: "missing_home_page", message: "No page has the path /" });

  const languages = new Set<SiteLocale>([doc.site.locale]);
  (doc.site.languages ?? []).forEach(({ locale }, index) => {
    if (languages.has(locale))
      issues.push({
        path: ["site", "languages", index, "locale"],
        code: "duplicate_language",
        message:
          locale === doc.site.locale
            ? `${locale} is the site's main language`
            : `${locale} is listed twice`,
      });
    languages.add(locale);
  });
  const prefixes = new Map<string, SiteLocale>(
    siteLanguages(doc, "preview").map((locale) => [localeInfo[locale].prefix, locale]),
  );
  doc.pages.forEach((page, index) => {
    const prefix = page.path.split("/")[1] ?? "";
    const locale = prefixes.get(prefix);
    if (locale)
      issues.push({
        path: ["pages", index, "path"],
        code: "language_prefix_taken",
        message: `Paths starting with /${prefix} hold the ${locale} version of the site`,
      });
  });

  doc.media.forEach((media, index) => {
    checkUnique("media", media.id, ["media", index, "id"], "duplicate_id", "media id");
  });

  const customFields = new Map<string, Fields>();
  doc.customSections.forEach((def, index) => {
    const path: IssuePath = ["customSections", index, "slug"];
    if (checkUnique("customSection", def.slug, path, "duplicate_slug", "custom section slug"))
      customFields.set(`custom:${def.slug}`, def.fields);
  });

  (doc.dataSources ?? []).forEach((source, index) => {
    checkUnique(
      "dataSource",
      source.slug,
      ["dataSources", index, "slug"],
      "duplicate_slug",
      "data source slug",
    );
  });
  doc.customSections.forEach((def, index) => {
    (def.dataSources ?? []).forEach((slug, at) => {
      references.push({
        kind: "dataSource",
        id: slug,
        path: ["customSections", index, "dataSources", at],
      });
    });
  });

  const collectionFields = new Map<string, Fields>();
  doc.collections.forEach((collection, index) => {
    const path: IssuePath = ["collections", index];
    const { id, slug } = collection;
    checkUnique("collectionSlug", slug, [...path, "slug"], "duplicate_slug", "collection slug");
    if (checkUnique("collection", id, [...path, "id"], "duplicate_id", "collection id"))
      collectionFields.set(id, collection.fields);
  });

  const checkSection = (section: Section, path: IssuePath) => {
    checkUnique("section", section.id, [...path, "id"], "duplicate_id", "section id");
    let fields: Fields;
    let schema: z.ZodType;
    if (isSectionType(section.type)) {
      const definition = sectionTypes[section.type];
      fields = definition.fields;
      schema = sectionPropsSchema(section.type);
      const variants: readonly { id: string }[] = definition.variants;
      if (section.variant !== undefined && !variants.some((v) => v.id === section.variant))
        issues.push({
          path: [...path, "variant"],
          code: "unknown_variant",
          message: `Section type ${section.type} has no variant ${section.variant}`,
        });
    } else {
      const custom = customFields.get(section.type);
      if (!custom) {
        issues.push({
          path: [...path, "type"],
          code: "unknown_section_type",
          message: `Unknown section type ${section.type}`,
        });
        return;
      }
      fields = custom;
      schema = fieldsSchema(custom);
    }
    const props = schema.safeParse(section.props);
    if (!props.success) {
      issues.push(...zodIssues(props.error, "invalid_props", [...path, "props"]));
      return;
    }
    const data = props.data as Record<string, unknown>;
    if (section.type === "contact") {
      const problems = contactPropsIssues(data as ContactFormProps, [...path, "props"]);
      if (problems.length > 0) {
        issues.push(...problems.map((p) => ({ ...p, code: "invalid_props" as const })));
        return;
      }
    }
    sectionProps.set(section, data);
    references.push(...collectReferences(fields, data, [...path, "props"]));
  };

  if (doc.site.header) checkSection(doc.site.header, ["site", "header"]);
  if (doc.site.footer) checkSection(doc.site.footer, ["site", "footer"]);
  doc.pages.forEach((page, pageIndex) => {
    page.sections.forEach((section, index) => {
      checkSection(section, ["pages", pageIndex, "sections", index]);
    });
  });

  doc.items.forEach((item, index) => {
    const path: IssuePath = ["items", index];
    checkUnique("item", item.id, [...path, "id"], "duplicate_id", "item id");
    const fields = collectionFields.get(item.collectionId);
    if (!fields) {
      issues.push({
        path: [...path, "collectionId"],
        code: "unknown_collection",
        message: `Item belongs to unknown collection ${item.collectionId}`,
      });
      return;
    }
    const parsedData = fieldsSchema(fields).safeParse(item.data);
    if (!parsedData.success) {
      issues.push(...zodIssues(parsedData.error, "invalid_item_data", [...path, "data"]));
      return;
    }
    const data = parsedData.data as Record<string, unknown>;
    itemData.set(item, data);
    references.push(...collectReferences(fields, data, [...path, "data"]));
  });

  const socialImage = doc.site.seo?.socialImage;
  if (socialImage)
    references.push({
      kind: "media",
      id: socialImage.mediaId,
      path: ["site", "seo", "socialImage"],
    });

  const favicon = doc.site.favicon;
  if (favicon) references.push({ kind: "media", id: favicon.mediaId, path: ["site", "favicon"] });

  const redirectSources = new Set((doc.site.redirects ?? []).map((redirect) => redirect.from));
  doc.site.files?.forEach((file, index) => {
    const path: IssuePath = ["site", "files", index];
    if (checkUnique("file path", file.path, [...path, "path"], "duplicate_path", "file path"))
      if (redirectSources.has(file.path))
        issues.push({
          path: [...path, "path"],
          code: "duplicate_path",
          message: `A redirect has the path ${file.path} as well; the file would be served instead`,
        });
    references.push({ kind: "media", id: file.mediaId, path: [...path, "mediaId"] });
  });

  const known = {
    page: new Set(doc.pages.map((p) => p.id)),
    media: new Set(doc.media.map((m) => m.id)),
    collection: new Set(doc.collections.map((c) => c.id)),
    dataSource: new Set((doc.dataSources ?? []).map((s) => s.slug)),
  };
  const dangling = {
    page: "dangling_page_link",
    media: "dangling_media_ref",
    collection: "dangling_collection_ref",
    dataSource: "dangling_data_ref",
  } as const;
  for (const reference of references)
    if (!known[reference.kind].has(reference.id))
      issues.push({
        path: reference.path,
        code: dangling[reference.kind],
        message: `Refers to ${reference.kind === "dataSource" ? "data source" : reference.kind} ${reference.id}, which is not in the document`,
      });

  if (issues.length > 0) return { ok: false, issues };

  const normalise = <S extends Section>(section: S): S => ({
    ...section,
    props: sectionProps.get(section) ?? section.props,
  });
  const { header, footer } = doc.site;
  const document: SiteDocument = {
    ...doc,
    site: {
      ...doc.site,
      ...(header && { header: normalise(header) }),
      ...(footer && { footer: normalise(footer) }),
    },
    pages: doc.pages.map((page) => ({ ...page, sections: page.sections.map(normalise) })),
    items: doc.items.map((item) => ({ ...item, data: itemData.get(item) ?? item.data })),
  };

  for (const locale of siteLanguages(document, "preview")) {
    if (!document.translations?.[locale]) continue;
    const translated = validateSiteDocument(translateDocument(document, locale));
    if (!translated.ok) issues.push(...translated.issues.map((issue) => ({ ...issue, locale })));
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, document, issues: [] };
}
