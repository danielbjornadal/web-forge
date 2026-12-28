import { siteLocales } from "@forge/schema";
import { z } from "zod";
import { getTranslations, updateTranslations } from "../services/translations";
import { siteId } from "./inputs";
import { operation } from "./operation";

const translations = "/sites/:siteId/translations" as const;

const locale = z.enum(siteLocales);

/** The texts of a site in its further languages. */
export const translationOperations = [
  operation({
    name: "getTranslations",
    route: `GET ${translations}`,
    agents: "read",
    description:
      "Every text of the draft to translate, once however often it is used: source is the original, kind text or richText, maxLength, multiline and mustContain its limits, and uses where it is. translations and suggestions (of an edited text's former translation) are by locale, so texts.filter((t) => !t.translations['en-GB']) are the missing ones. pages holds each page's paths by locale. Needs sites:read.",
    input: z.strictObject({ siteId }),
    run: ({ deps, principal }, input) => getTranslations(deps, principal, input.siteId),
    answer: ({ siteId: _, texts, ...view }) => ({
      ...view,
      texts: texts.map(({ uses, ...text }) => ({
        ...text,
        uses: uses.map(({ area, pageId, sectionId, itemId, mediaId, field }) => ({
          area,
          pageId,
          sectionId,
          itemId,
          mediaId,
          field,
        })),
      })),
    }),
    example: {
      draftRevision: 12,
      locale: "nb-NO",
      languages: [{ locale: "en-GB", live: false, translated: 10, total: 42 }],
      pages: [
        { id: "c1d8f7f6-…", path: "/om-oss", title: "Om oss", paths: { "en-GB": "/about-us" } },
      ],
      texts: [
        {
          key: "5ccb9bc10a16c6d3",
          kind: "text",
          source: "Om oss",
          maxLength: 120,
          multiline: false,
          translations: { "en-GB": "About us" },
          suggestions: {},
          uses: [
            {
              area: "page",
              pageId: "c1d8f7f6-…",
              sectionId: "hero",
              itemId: undefined,
              mediaId: undefined,
              field: "heading",
            },
          ],
        },
      ],
    },
  }),
  operation({
    name: "updateTranslations",
    route: `PATCH ${translations}`,
    agents: "write",
    module: null,
    description:
      "Sets translations by key from getTranslations, and page addresses in a further language without its prefix. Send many at once; what is not sent stays, and null removes one, which shows the original. A richText source takes a rich text document. They show on the site after the next publish, for languages with live true. Needs sites:write.",
    input: z.strictObject({
      siteId,
      texts: z
        .array(
          z.strictObject({
            key: z.string(),
            locale,
            value: z.union([z.string(), z.record(z.string(), z.unknown())]).nullable(),
          }),
        )
        .max(2000)
        .default([]),
      paths: z
        .array(z.strictObject({ pageId: z.string(), locale, path: z.string().nullable() }))
        .max(500)
        .default([]),
    }),
    run: ({ deps, principal }, { siteId: site, ...input }) =>
      updateTranslations(deps, principal, site, input as Parameters<typeof updateTranslations>[3]),
    answer: ({ draftRevision, languages }) => ({ draftRevision, languages }),
    example: {
      draftRevision: 13,
      languages: [{ locale: "en-GB", live: false, translated: 42, total: 42 }],
    },
  }),
];
