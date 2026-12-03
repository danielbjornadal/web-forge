import {
  and,
  eq,
  type SiteTranslationRow,
  type StoredTranslation,
  sites,
  siteTranslations,
} from "@forge/db";
import {
  collectTexts,
  localeInfo,
  pagePathSchema,
  richTextSchema,
  type SiteDocument,
  type SiteLanguage,
  type SiteLocale,
  sameKind,
  siteLanguages,
  siteLocales,
  type TextEntry,
  type TranslatableText,
  textKey,
  translatableTextSchema,
  validateSiteDocument,
} from "@forge/schema";
import { z } from "zod";
import { authorizeSite, type SiteRow } from "../auth/authorize";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import { recordAudit } from "./audit";
import type { DbOrTx } from "./db";
import type { ServiceDeps } from "./deps";
import { assembleDraft, touchDraft } from "./draft";

/** The most translations kept per language; texts no longer used go first. */
const MAX_STORED_TEXTS = 20_000;

type ByLocale<T> = Partial<Record<SiteLocale, T>>;

/** A text of the draft with its translation into each further language. */
export type TranslationTextView = TextEntry & {
  translations: ByLocale<TranslatableText>;
  /** For a text without a translation: the translation of the text that was in its place before it was edited. */
  suggestions: ByLocale<TranslatableText>;
};

export type TranslationsView = {
  siteId: string;
  draftRevision: number;
  /** The main language, which every text is written in. */
  locale: SiteLocale;
  languages: (SiteLanguage & { translated: number; total: number })[];
  texts: TranslationTextView[];
  /** Each page with its address in every further language; the home page keeps `/`. */
  pages: { id: string; path: string; title: string; paths: ByLocale<string> }[];
};

/** The draft with field defaults filled in, so its texts are those the site shows. */
function shownDocument(assembled: SiteDocument): SiteDocument {
  const result = validateSiteDocument({ ...assembled, translations: undefined });
  return result.ok ? result.document : assembled;
}

async function readRows(db: DbOrTx, siteId: string): Promise<SiteTranslationRow[]> {
  return db.select().from(siteTranslations).where(eq(siteTranslations.siteId, siteId));
}

function buildView(site: SiteRow, document: SiteDocument, rows: SiteTranslationRow[]) {
  const entries = collectTexts(document);
  const used = new Set(entries.map((entry) => entry.key));
  const languages = siteLanguages(document, "preview");
  const byLocale = new Map(rows.map((row) => [row.locale, row]));
  const stored = new Map<SiteLocale, Map<string, StoredTranslation>>();
  const unusedBySlot = new Map<SiteLocale, Map<string, StoredTranslation>>();
  for (const locale of languages) {
    const texts = new Map<string, StoredTranslation>();
    const bySlot = new Map<string, StoredTranslation>();
    for (const entry of byLocale.get(locale)?.texts ?? []) {
      if (!sameKind(entry.source, entry.value)) continue;
      const key = textKey(entry.source);
      texts.set(key, entry);
      if (!used.has(key)) for (const slot of entry.slots) bySlot.set(slot, entry);
    }
    stored.set(locale, texts);
    unusedBySlot.set(locale, bySlot);
  }

  const texts = entries.map((entry): TranslationTextView => {
    const translations: ByLocale<TranslatableText> = {};
    const suggestions: ByLocale<TranslatableText> = {};
    for (const locale of languages) {
      const translated = stored.get(locale)?.get(entry.key);
      if (translated) {
        translations[locale] = translated.value;
        continue;
      }
      const slots = unusedBySlot.get(locale);
      const earlier = entry.uses.map((use) => slots?.get(use.slot)).find(Boolean);
      if (earlier && sameKind(entry.source, earlier.value)) suggestions[locale] = earlier.value;
    }
    return { ...entry, translations, suggestions };
  });

  const settings = document.site.languages ?? [];
  return {
    siteId: site.id,
    draftRevision: site.draftRevision,
    locale: document.site.locale,
    languages: languages.map((locale) => ({
      locale,
      live: settings.find((language) => language.locale === locale)?.live ?? false,
      translated: texts.filter((text) => text.translations[locale] !== undefined).length,
      total: texts.length,
    })),
    texts,
    pages: document.pages.map((page) => {
      const paths: ByLocale<string> = {};
      if (page.path !== "/")
        for (const locale of languages) {
          const path = byLocale.get(locale)?.paths[page.id];
          if (path) paths[locale] = path;
        }
      return { id: page.id, path: page.path, title: page.title, paths };
    }),
  } satisfies TranslationsView;
}

/** The draft's texts to translate, with their translations and suggestions, and the page addresses per language. */
export async function getTranslations(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
): Promise<TranslationsView> {
  await authorizeSite(deps.db, principal, siteId, "read");
  return deps.db.transaction(
    async (tx) => {
      const [site] = await tx.select().from(sites).where(eq(sites.id, siteId));
      if (!site) throw new AppError("not_found", "Site not found");
      const document = shownDocument(await assembleDraft(tx, site));
      return buildView(site, document, await readRows(tx, siteId));
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

const localeSchema = z.enum(siteLocales);

export const updateTranslationsInputSchema = z
  .strictObject({
    /** Translations by text key; `null` (or an empty text) removes one. */
    texts: z
      .array(
        z.strictObject({
          key: z.string().max(32),
          locale: localeSchema,
          value: translatableTextSchema.nullable(),
        }),
      )
      .max(2000)
      .default([]),
    /** Page addresses in a further language, without its prefix; `null` returns to the main language's. */
    paths: z
      .array(
        z.strictObject({
          pageId: z.string().max(64),
          locale: localeSchema,
          path: pagePathSchema.nullable(),
        }),
      )
      .max(500)
      .default([]),
  })
  .refine((input) => input.texts.length + input.paths.length > 0, {
    message: "Send texts, paths or both",
  });

export type UpdateTranslationsInput = z.input<typeof updateTranslationsInputSchema>;

type Problem = { path: (string | number)[]; message: string };

/** Whether rich text holds any text; an empty document removes a translation, as an empty text does. */
function isEmpty(value: TranslatableText): boolean {
  if (typeof value === "string") return value.trim() === "";
  return !JSON.stringify(value).includes('"text":');
}

/** The value as a translation of `entry` may be, or a problem with it. */
function checkValue(entry: TextEntry, value: TranslatableText): string | null {
  if (entry.kind === "text") {
    if (typeof value !== "string") return "The original is plain text, so its translation is too";
    if (entry.maxLength !== undefined && value.length > entry.maxLength)
      return `At most ${entry.maxLength} characters`;
    if (!entry.multiline && /[\r\n]/.test(value)) return "Line breaks are not allowed";
    if (entry.mustContain && !value.includes(entry.mustContain))
      return `The translation must hold ${entry.mustContain}`;
    return null;
  }
  if (typeof value === "string") return "The original is rich text, so its translation is too";
  return richTextSchema.safeParse(value).success ? null : "Not a valid rich text document";
}

/**
 * Sets and removes translations of the draft's texts and page addresses in further languages,
 * entry by entry: what is not sent stays. A text is named by its key from `getTranslations`;
 * a key no text of the draft has any more is refused, so a translation never lands on a text
 * that changed meanwhile. Each translation must keep to the limits of every place its text is
 * used. Answers the translations as they are after the change.
 */
export async function updateTranslations(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  input: UpdateTranslationsInput,
): Promise<TranslationsView> {
  const data = updateTranslationsInputSchema.parse(input);
  const authorized = await authorizeSite(deps.db, principal, siteId, "write");
  return deps.db.transaction(async (tx) => {
    await touchDraft(tx, siteId);
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId));
    if (!site) throw new AppError("not_found", "Site not found");
    const document = shownDocument(await assembleDraft(tx, site));
    const entries = new Map(collectTexts(document).map((entry) => [entry.key, entry]));
    const languages = new Set(siteLanguages(document, "preview"));
    const problems: Problem[] = [];
    const noLanguage = (locale: SiteLocale) =>
      `The site has no further language ${locale}; add it to the site's languages first`;

    type TextChange = { entry: TextEntry; value: TranslatableText | null };
    const textChanges = new Map<SiteLocale, TextChange[]>();
    for (const [index, { key, locale, value }] of data.texts.entries()) {
      if (!languages.has(locale)) {
        problems.push({ path: ["texts", index, "locale"], message: noLanguage(locale) });
        continue;
      }
      const entry = entries.get(key);
      if (!entry) {
        problems.push({
          path: ["texts", index, "key"],
          message: "No text of the site has this key; read the translations again",
        });
        continue;
      }
      const kept = value === null || isEmpty(value) ? null : value;
      const problem = kept === null ? null : checkValue(entry, kept);
      if (problem) {
        problems.push({ path: ["texts", index, "value"], message: problem });
        continue;
      }
      const list = textChanges.get(locale) ?? [];
      list.push({ entry, value: kept });
      textChanges.set(locale, list);
    }

    const pages = new Map(document.pages.map((page) => [page.id, page]));
    const pathChanges = new Map<SiteLocale, { pageId: string; path: string | null }[]>();
    for (const [index, { pageId, locale, path }] of data.paths.entries()) {
      if (!languages.has(locale)) {
        problems.push({ path: ["paths", index, "locale"], message: noLanguage(locale) });
        continue;
      }
      const page = pages.get(pageId);
      if (!page) {
        problems.push({ path: ["paths", index, "pageId"], message: "No such page" });
        continue;
      }
      if (page.path === "/" && path !== null && path !== "/") {
        problems.push({
          path: ["paths", index, "path"],
          message: "The home page keeps the address / in every language",
        });
        continue;
      }
      const prefix = localeInfo[locale].prefix;
      if (path?.split("/")[1] === prefix) {
        problems.push({
          path: ["paths", index, "path"],
          message: `Leave out /${prefix}: it is added to every address in ${locale}`,
        });
        continue;
      }
      const list = pathChanges.get(locale) ?? [];
      list.push({ pageId, path: page.path === "/" || path === page.path ? null : path });
      pathChanges.set(locale, list);
    }
    if (problems.length > 0)
      throw new AppError("validation_failed", "Some translations are invalid", problems);

    const rows = new Map((await readRows(tx, siteId)).map((row) => [row.locale, row]));
    for (const locale of new Set([...textChanges.keys(), ...pathChanges.keys()])) {
      const row = rows.get(locale);
      const texts = new Map((row?.texts ?? []).map((entry) => [textKey(entry.source), entry]));
      for (const { entry, value } of textChanges.get(locale) ?? []) {
        texts.delete(entry.key);
        if (value !== null)
          texts.set(entry.key, {
            source: entry.source,
            value,
            slots: entry.uses.map((use) => use.slot),
          });
      }
      let kept = [...texts.entries()];
      if (kept.length > MAX_STORED_TEXTS) {
        const unused = kept.filter(([key]) => !entries.has(key));
        const drop = new Set(unused.slice(0, kept.length - MAX_STORED_TEXTS).map(([key]) => key));
        kept = kept.filter(([key]) => !drop.has(key));
        if (kept.length > MAX_STORED_TEXTS)
          throw new AppError(
            "conflict",
            `A language holds at most ${MAX_STORED_TEXTS} translations`,
            { reason: "too_many_translations", locale },
          );
      }
      const paths: Record<string, string> = { ...row?.paths };
      for (const { pageId, path } of pathChanges.get(locale) ?? []) {
        if (path === null) delete paths[pageId];
        else paths[pageId] = path;
      }
      const changed = new Set((pathChanges.get(locale) ?? []).map((change) => change.pageId));
      const atPath = new Map<string, string[]>();
      for (const page of document.pages) {
        const path = page.path === "/" ? "/" : (paths[page.id] ?? page.path);
        atPath.set(path, [...(atPath.get(path) ?? []), page.id]);
      }
      for (const [path, ids] of atPath) {
        const pageId = ids.length > 1 ? ids.find((id) => changed.has(id)) : undefined;
        if (pageId)
          throw new AppError("conflict", `Another page has the address ${path} in ${locale}`, {
            field: "path",
            locale,
            pageId,
          });
      }
      const values = { texts: kept.map(([, entry]) => entry), paths };
      if (row)
        await tx
          .update(siteTranslations)
          .set(values)
          .where(and(eq(siteTranslations.siteId, siteId), eq(siteTranslations.locale, locale)));
      else await tx.insert(siteTranslations).values({ siteId, locale, ...values });
    }

    await recordAudit(tx, {
      actor: principal,
      workspaceId: authorized.workspaceId,
      siteId,
      action: "translations.update",
      details: {
        locales: [...new Set([...data.texts, ...data.paths].map((change) => change.locale))],
        texts: data.texts.length,
        paths: data.paths.length,
      },
    });
    return buildView(site, document, await readRows(tx, siteId));
  });
}
