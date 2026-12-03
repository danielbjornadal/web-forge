import { pagePathSchema, siteLocales, type TextUse, translatableTextSchema } from "@forge/schema";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { AppError } from "../../errors";
import {
  getTranslations,
  type TranslationsView,
  updateTranslations,
} from "../../services/translations";
import { siteId } from "../inputs";
import { annotations, defineTool, type ToolContext } from "../tool";

const locale = z
  .enum(siteLocales)
  .describe("A further language of the site, from languages in forge_get_site's settings.");

/** Where a text is used, for people: `Page /om-oss › section hero › heading`. */
function location(use: TextUse, paths: Map<string, string>): string {
  const field = use.field;
  if (use.area === "page") {
    const page = `Page ${paths.get(use.pageId ?? "") ?? use.pageId}`;
    return use.sectionId ? `${page} › section ${use.sectionId} › ${field}` : `${page} › ${field}`;
  }
  if (use.area === "collection") return `Collection item ${use.itemId} › ${field}`;
  if (use.mediaId) return `Media ${use.mediaId} › ${field}`;
  if (use.sectionId) return `Site header or footer (${use.sectionId}) › ${field}`;
  return `Site settings › ${field}`;
}

function progress(view: TranslationsView): string {
  return view.languages.length === 0
    ? "The site has no further languages."
    : view.languages
        .map((l) => `${l.locale}${l.live ? "" : " (not live)"}: ${l.translated} of ${l.total}`)
        .join(", ");
}

export function registerTranslationTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal } = ctx;

  defineTool(
    server,
    ctx,
    "forge_get_translations",
    {
      title: "Get translations",
      description:
        "Every text of the site's draft to translate, once per original text however often it is used: its key, kind (text or richText), the original, its limits (maxLength, multiline, mustContain) and where it is used, with its translation into each further language and, for an edited text, a suggestion: the translation of the text that was in its place. Also each page's address per language. With locale, only that language; with missing, only texts it lacks.",
      input: z.strictObject({
        siteId,
        locale: locale.optional(),
        missing: z
          .boolean()
          .default(false)
          .describe("Only texts without a translation into locale; needs locale."),
      }),
      output: z.looseObject({ texts: z.array(z.looseObject({ key: z.string() })) }),
      annotations: annotations.read,
    },
    async ({ siteId: site, locale: only, missing }) => {
      if (missing && !only)
        throw new AppError("validation_failed", "missing needs a locale", [
          { path: ["locale"], message: "Name the language whose missing translations to list" },
        ]);
      const view = await getTranslations(deps, principal, site);
      const paths = new Map(view.pages.map((page) => [page.id, page.path]));
      const texts = view.texts
        .filter((text) => !(missing && only && text.translations[only] !== undefined))
        .map(({ uses, translations, suggestions, ...text }) => ({
          ...text,
          where: uses.map((use) => location(use, paths)),
          ...(only
            ? {
                ...(translations[only] !== undefined && { translation: translations[only] }),
                ...(suggestions[only] !== undefined && { suggestion: suggestions[only] }),
              }
            : { translations, suggestions }),
        }));
      return {
        summary: `${texts.length} texts. ${progress(view)}`,
        data: {
          locale: view.locale,
          languages: view.languages,
          texts,
          pages: view.pages.map(({ paths: byLocale, ...page }) => ({
            ...page,
            ...(only ? { translatedPath: byLocale[only] ?? null } : { paths: byLocale }),
          })),
        },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_set_translations",
    {
      title: "Set translations",
      description:
        "Sets translations of the draft's texts by key from forge_get_translations, and page addresses in a further language (without the language prefix; the home page keeps /). Send many in one call; what you do not send stays. A value of null or an empty text removes a translation, which shows the original again. A rich text original takes a rich text document. A key no text has any more is refused: read the translations again. Translations show on the published site after forge_publish_site, for languages with live true.",
      input: z.strictObject({
        siteId,
        texts: z
          .array(
            z.strictObject({
              key: z.string().describe("The text's key from forge_get_translations."),
              locale,
              value: translatableTextSchema
                .nullable()
                .describe(
                  "The translation: text for a text, a rich text document for rich text; null removes it.",
                ),
            }),
          )
          .max(2000)
          .default([]),
        paths: z
          .array(
            z.strictObject({
              pageId: z.string(),
              locale,
              path: pagePathSchema
                .nullable()
                .describe("Such as /about-us, in the language; null returns to the main path."),
            }),
          )
          .max(500)
          .default([]),
      }),
      output: z.looseObject({ languages: z.array(z.unknown()) }),
      annotations: annotations.update,
    },
    async ({ siteId: site, texts, paths }) => {
      const view = await updateTranslations(deps, principal, site, { texts, paths });
      return {
        summary: `Saved ${texts.length} translations and ${paths.length} addresses; draft revision ${view.draftRevision}. ${progress(view)}`,
        data: { draftRevision: view.draftRevision, languages: view.languages },
      };
    },
  );
}
