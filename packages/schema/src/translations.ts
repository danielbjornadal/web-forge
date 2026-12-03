import type { FieldDef, Fields } from "./fields";
import { localeInfo, type SiteLocale } from "./locales";
import type { IssuePath } from "./references";
import type { RichTextBlock, RichTextDocument, RichTextListItem } from "./rich-text";
import { isSectionType, sectionTypes } from "./sections";
import type { Redirect, Section, SiteDocument, Translation } from "./site";

/** A text people entered: plain text, or a rich text document. */
export type TranslatableText = string | RichTextDocument;

/** One place a text is used. */
export type TextUse = {
  /** Where the value is in the site document: `["pages", 0, "sections", 2, "props", "heading"]`. */
  path: IssuePath;
  /** `site` for settings, the header, the footer and media descriptions. */
  area: "site" | "page" | "collection";
  pageId?: string;
  /** The section, header or footer the text is in. */
  sectionId?: string;
  collectionId?: string;
  itemId?: string;
  mediaId?: string;
  /** The dotted path inside the section's props, the item's data, the page or the settings: `items.0.title`. */
  field: string;
  /** The place by ids, which outlives edits of the text: an edited text is offered its old translation by it. */
  slot: string;
};

/** What a translation of a text must keep to: the strictest of every place it is used. */
export type TextLimits = {
  maxLength?: number;
  /** Line breaks are allowed. */
  multiline: boolean;
  /** Text the translation must hold, such as `%s` in the title template. */
  mustContain?: string;
};

/** A text of the site to translate, once however often it is used. */
export type TextEntry = TextLimits & {
  /** The text's key: a hash of the original, the same wherever it is used. */
  key: string;
  kind: "text" | "richText";
  source: TranslatableText;
  uses: TextUse[];
};

type Place = { use: TextUse; limits: TextLimits };

/** Called for each text with letters; returns its replacement, or undefined to keep it. */
type Visit = (source: TranslatableText, place: Place) => TranslatableText | undefined;

type Context = {
  visit: Visit;
  scope: Pick<TextUse, "area" | "pageId" | "sectionId" | "collectionId" | "itemId" | "mediaId">;
  slot: string;
  path: IssuePath;
  field: string[];
};

const letter = /\p{L}/u;

function child(context: Context, key: string | number): Context {
  return { ...context, path: [...context.path, key], field: [...context.field, String(key)] };
}

function place(context: Context, limits: TextLimits): Place {
  const field = context.field.join(".");
  return {
    use: { ...context.scope, path: context.path, field, slot: `${context.slot}:${field}` },
    limits,
  };
}

function text(context: Context, value: string, limits: TextLimits): string {
  if (!letter.test(value)) return value;
  const next = context.visit(value, place(context, limits));
  return typeof next === "string" ? next : value;
}

function richTextHasLetter(blocks: readonly (RichTextBlock | RichTextListItem)[]): boolean {
  return blocks.some((block) =>
    block.type === "paragraph" || block.type === "heading"
      ? (block.content ?? []).some((node) => node.type === "text" && letter.test(node.text))
      : richTextHasLetter(block.content),
  );
}

function isRichText(value: unknown): value is RichTextDocument {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { type?: unknown }).type === "doc" &&
    Array.isArray((value as { content?: unknown }).content)
  );
}

function richText(context: Context, value: RichTextDocument): RichTextDocument {
  if (!richTextHasLetter(value.content)) return value;
  const next = context.visit(value, place(context, { multiline: true }));
  return isRichText(next) ? next : value;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Replaces the `key` text of an object, keeping the object when nothing changed. */
function withText<T extends Record<string, unknown>>(
  value: T,
  key: string,
  context: Context,
  limits: TextLimits,
): T {
  const current = value[key];
  if (typeof current !== "string") return value;
  const next = text(child(context, key), current, limits);
  return next === current ? value : { ...value, [key]: next };
}

const linkLabel: TextLimits = { maxLength: 120, multiline: false };
const imageAlt: TextLimits = { maxLength: 300, multiline: false };

function mapValue(def: FieldDef, value: unknown, context: Context): unknown {
  switch (def.kind) {
    case "text":
      if (def.translate === false || typeof value !== "string") return value;
      return text(context, value, {
        ...(def.maxLength !== undefined && { maxLength: def.maxLength }),
        multiline: Boolean(def.multiline),
      });
    case "richText":
      return isRichText(value) ? richText(context, value) : value;
    case "link":
      return isRecord(value) ? withText(value, "label", context, linkLabel) : value;
    case "image":
      return isRecord(value) ? withText(value, "alt", context, imageAlt) : value;
    case "list": {
      if (!Array.isArray(value)) return value;
      const items = value.map((item, index) => mapValue(def.of, item, child(context, index)));
      return items.every((item, index) => item === value[index]) ? value : items;
    }
    case "group":
      return isRecord(value) ? mapValues(def.fields, value, context) : value;
    default:
      return value;
  }
}

function mapValues(
  fields: Fields,
  values: Record<string, unknown>,
  context: Context,
): Record<string, unknown> {
  let out = values;
  for (const [name, def] of Object.entries(fields)) {
    const value = values[name];
    if (value === undefined) continue;
    const next = mapValue(def, value, child(context, name));
    if (next === value) continue;
    if (out === values) out = { ...values };
    out[name] = next;
  }
  return out;
}

/**
 * Visits every text people entered in the document, in the order the Studio lists them:
 * the header, the search texts, the footer, notes of opening hours, then each page with its
 * sections, each collection item and each media description. Data fields
 * (`translate: false`), select values and texts without a letter (`08:00–16:00`) are not
 * visited. Returns the document with each text `visit` replaced.
 */
export function walkTexts(document: SiteDocument, visit: Visit): SiteDocument {
  const { site } = document;
  const custom = new Map(document.customSections.map((def) => [`custom:${def.slug}`, def.fields]));
  const fieldsOf = (type: string): Fields | undefined =>
    isSectionType(type) ? sectionTypes[type].fields : custom.get(type);
  const siteContext = (path: IssuePath, field: string[]): Context => ({
    visit,
    scope: { area: "site" },
    slot: "site",
    path,
    field,
  });
  const section = <S extends Section>(value: S, context: Context): S => {
    const fields = fieldsOf(value.type);
    if (!fields) return value;
    const props = mapValues(fields, value.props, {
      ...context,
      scope: { ...context.scope, sectionId: value.id },
      slot: `s:${value.id}`,
      path: [...context.path, "props"],
      field: [],
    });
    return props === value.props ? value : { ...value, props };
  };

  const header = site.header && section(site.header, siteContext(["site", "header"], []));
  const seoContext = siteContext(["site", "seo"], ["seo"]);
  let seo = site.seo;
  if (seo) {
    seo = withText(seo, "titleTemplate", seoContext, {
      maxLength: 120,
      multiline: false,
      mustContain: "%s",
    });
    seo = withText(seo, "description", seoContext, { maxLength: 300, multiline: true });
    if (seo.socialImage) {
      const socialImage = withText(
        seo.socialImage,
        "alt",
        child(seoContext, "socialImage"),
        imageAlt,
      );
      if (socialImage !== seo.socialImage) seo = { ...seo, socialImage };
    }
  }
  const footer = site.footer && section(site.footer, siteContext(["site", "footer"], []));
  let business = site.business;
  const exceptions = business?.openingHours?.exceptions;
  if (business?.openingHours && exceptions) {
    const hours = siteContext(
      ["site", "business", "openingHours", "exceptions"],
      ["business", "openingHours", "exceptions"],
    );
    const next = exceptions.map((exception, index) =>
      withText(exception, "note", child(hours, index), { maxLength: 120, multiline: false }),
    );
    if (next.some((exception, index) => exception !== exceptions[index]))
      business = {
        ...business,
        openingHours: { ...business.openingHours, exceptions: next },
      };
  }

  const pages = document.pages.map((page, index) => {
    const context: Context = {
      visit,
      scope: { area: "page", pageId: page.id },
      slot: `p:${page.id}`,
      path: ["pages", index],
      field: [],
    };
    let next = withText(page, "title", context, { maxLength: 120, multiline: false });
    next = withText(next, "description", context, { maxLength: 300, multiline: true });
    const sections = page.sections.map((value, at) =>
      section(value, {
        ...context,
        path: [...context.path, "sections", at],
      }),
    );
    return sections.every((value, at) => value === page.sections[at])
      ? next
      : { ...next, sections };
  });

  const collectionFields = new Map(document.collections.map((c) => [c.id, c.fields]));
  const items = document.items.map((item, index) => {
    const fields = collectionFields.get(item.collectionId);
    if (!fields) return item;
    const data = mapValues(fields, item.data, {
      visit,
      scope: { area: "collection", collectionId: item.collectionId, itemId: item.id },
      slot: `i:${item.id}`,
      path: ["items", index, "data"],
      field: [],
    });
    return data === item.data ? item : { ...item, data };
  });

  const media = document.media.map((ref, index) =>
    withText(
      ref,
      "alt",
      {
        visit,
        scope: { area: "site", mediaId: ref.id },
        slot: `m:${ref.id}`,
        path: ["media", index],
        field: [],
      },
      imageAlt,
    ),
  );

  return {
    ...document,
    site: {
      ...site,
      ...(header && { header }),
      ...(seo && { seo }),
      ...(footer && { footer }),
      ...(business && { business }),
    },
    pages,
    items,
    media,
  };
}

/** JSON with object keys sorted, so equal rich text gives equal text however its keys were ordered. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    isRecord(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );
}

/** A 64-bit hash as 16 hex digits (cyrb53's two halves); a site holds far too few texts to collide. */
function hash(value: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

/** The key of an original text: the same for equal texts, whatever field they are in. */
export function textKey(source: TranslatableText): string {
  return hash(typeof source === "string" ? `t${source}` : `r${canonicalJson(source)}`);
}

/** Whether a translation is of the same kind as its original: text for text, rich text for rich text. */
export function sameKind(source: TranslatableText, value: TranslatableText): boolean {
  return typeof source === typeof value;
}

/**
 * Every text of the document to translate, once per original text, with each place it is
 * used and the limits of all of them. The document should be validated, so defaults are in.
 */
export function collectTexts(document: SiteDocument): TextEntry[] {
  const entries = new Map<string, TextEntry>();
  walkTexts(document, (source, { use, limits }) => {
    const key = textKey(source);
    const entry = entries.get(key);
    if (!entry) {
      entries.set(key, {
        key,
        kind: typeof source === "string" ? "text" : "richText",
        source,
        ...limits,
        uses: [use],
      });
      return undefined;
    }
    entry.uses.push(use);
    entry.multiline &&= limits.multiline;
    if (limits.maxLength !== undefined)
      entry.maxLength = Math.min(entry.maxLength ?? limits.maxLength, limits.maxLength);
    if (limits.mustContain !== undefined) entry.mustContain = limits.mustContain;
    return undefined;
  });
  return [...entries.values()];
}

/** The further languages of the site: unique, never its main language, live ones only for the published site. */
export function siteLanguages(
  document: Pick<SiteDocument, "site">,
  mode: "published" | "preview",
): SiteLocale[] {
  const { locale, languages = [] } = document.site;
  const seen = new Set<SiteLocale>([locale]);
  const result: SiteLocale[] = [];
  for (const language of languages) {
    if (seen.has(language.locale) || (mode === "published" && !language.live)) continue;
    seen.add(language.locale);
    result.push(language.locale);
  }
  return result;
}

/** A path of a further language's pages as visitors see it: `/en` for its home page, `/en/about-us`. */
export function prefixedPath(locale: SiteLocale, path: string): string {
  const prefix = `/${localeInfo[locale].prefix}`;
  return path === "/" ? prefix : `${prefix}${path}`;
}

/**
 * The document in one of its further languages, as an ordinary site document: each text with
 * a translation replaced, every other in the main language; pages at their translated paths,
 * with redirects from their main-language paths; `site.locale` the language, and its own
 * custom section HTML over the main language's. Paths are without the language prefix, which
 * the renderer adds to every address.
 */
export function translateDocument(document: SiteDocument, locale: SiteLocale): SiteDocument {
  const translation = document.translations?.[locale];
  const values = new Map<string, TranslatableText>();
  for (const { source, value } of translation?.texts ?? [])
    if (sameKind(source, value)) values.set(textKey(source), value);
  const walked =
    values.size > 0 ? walkTexts(document, (source) => values.get(textKey(source))) : document;

  const paths = translation?.paths ?? {};
  const pathOf = new Map<string, string>();
  for (const page of document.pages) {
    const translated = page.path === "/" ? undefined : paths[page.id];
    pathOf.set(page.path, translated ?? page.path);
  }
  const pages = walked.pages.map((page) => ({ ...page, path: pathOf.get(page.path) ?? page.path }));
  const taken = new Set(pages.map((page) => page.path));
  const redirects: Redirect[] = (walked.site.redirects ?? []).map((redirect) => {
    const to = redirect.to.startsWith("/") ? pathOf.get(redirect.to) : undefined;
    return to === undefined ? redirect : { ...redirect, to };
  });
  const from = new Set(redirects.map((redirect) => redirect.from));
  for (const [original, translated] of pathOf)
    if (original !== translated && !taken.has(original) && !from.has(original))
      if (redirects.length < 1000) redirects.push({ from: original, to: translated });

  const { languages: _languages, ...site } = walked.site;
  const { translations: _translations, rendered: mainRendered, ...rest } = walked;
  const rendered = translation?.rendered
    ? { ...mainRendered, ...translation.rendered }
    : mainRendered;
  return {
    ...rest,
    site: { ...site, locale, ...(redirects.length > 0 && { redirects }) },
    pages,
    ...(rendered && { rendered }),
  };
}

/**
 * The document with the translations it uses: one for each further language (live ones only
 * with `liveOnly`), each holding only the texts the document has now and the paths of pages it
 * has, without custom section HTML. Texts no longer used stay in the store, not in documents.
 */
export function pruneTranslations(
  document: SiteDocument,
  options: { liveOnly: boolean },
): SiteDocument {
  const { translations, ...rest } = document;
  const locales = siteLanguages(document, options.liveOnly ? "published" : "preview");
  if (locales.length === 0) return rest;
  const used = new Set(collectTexts(document).map((entry) => entry.key));
  const pageIds = new Set(document.pages.filter((p) => p.path !== "/").map((p) => p.id));
  const kept: Partial<Record<SiteLocale, Translation>> = {};
  for (const locale of locales) {
    const translation = translations?.[locale];
    const texts = (translation?.texts ?? []).filter(
      ({ source, value }) => sameKind(source, value) && used.has(textKey(source)),
    );
    const paths = Object.fromEntries(
      Object.entries(translation?.paths ?? {}).filter(([pageId]) => pageIds.has(pageId)),
    );
    kept[locale] = { texts, ...(Object.keys(paths).length > 0 && { paths }) };
  }
  return { ...rest, translations: kept };
}

/** How many of the document's texts have a translation into `locale`, of how many. */
export function translationProgress(
  document: SiteDocument,
  locale: SiteLocale,
): { translated: number; total: number } {
  const entries = collectTexts(document);
  const done = new Set(
    (document.translations?.[locale]?.texts ?? [])
      .filter(({ source, value }) => sameKind(source, value))
      .map(({ source }) => textKey(source)),
  );
  return {
    translated: entries.filter((entry) => done.has(entry.key)).length,
    total: entries.length,
  };
}
