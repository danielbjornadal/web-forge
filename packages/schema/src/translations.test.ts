import { describe, expect, it } from "vitest";
import type { RichTextDocument } from "./rich-text";
import type { SiteDocument, Translation } from "./site";
import { defaultThemeTokens } from "./theme";
import { collectTexts, pruneTranslations, translateDocument } from "./translations";

const paragraph = (text: string): RichTextDocument => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

function document(translation: Translation): SiteDocument {
  return {
    site: {
      name: "Bakeriet",
      templateId: "classic",
      theme: defaultThemeTokens,
      locale: "nb-NO",
      languages: [{ locale: "en-GB", live: true }],
      redirects: [{ from: "/about.html", to: "/om-oss" }],
    },
    pages: [
      {
        id: "home",
        path: "/",
        title: "Hjem",
        sections: [
          {
            id: "hero",
            type: "hero",
            props: {
              heading: "Ferskt brød",
              primaryAction: { type: "page", pageId: "about", label: "Om oss" },
            },
          },
          {
            id: "services",
            type: "services",
            props: { items: [{ title: "Brød" }, { title: "Kaker" }] },
          },
          { id: "text", type: "text", props: { body: paragraph("Vi baker hver dag.") } },
        ],
      },
      { id: "about", path: "/om-oss", title: "Om oss", sections: [] },
    ],
    collections: [],
    items: [],
    media: [],
    customSections: [],
    translations: { "en-GB": translation },
  };
}

const services = (doc: SiteDocument) =>
  ((doc.pages[0]?.sections[1]?.props.items ?? []) as { title: string }[]).map((item) => item.title);

describe("translateDocument", () => {
  it.each<
    [string, Translation, (doc: SiteDocument) => void, (doc: SiteDocument) => unknown, unknown]
  >([
    [
      "a text wherever it is used",
      { texts: [{ source: "Om oss", value: "About us" }] },
      () => {},
      (doc) => [doc.pages[1]?.title, doc.pages[0]?.sections[0]?.props.primaryAction],
      ["About us", { type: "page", pageId: "about", label: "About us" }],
    ],
    [
      "a text without a translation in the main language",
      { texts: [{ source: "Brød", value: "Bread" }] },
      () => {},
      services,
      ["Bread", "Kaker"],
    ],
    [
      "list items moved after they were translated",
      { texts: [{ source: "Kaker", value: "Cakes" }] },
      (doc) => {
        const props = doc.pages[0]?.sections[1]?.props as { items: unknown[] };
        props.items.reverse();
      },
      services,
      ["Cakes", "Brød"],
    ],
    [
      "rich text",
      { texts: [{ source: paragraph("Vi baker hver dag."), value: paragraph("We bake daily.") }] },
      () => {},
      (doc) => doc.pages[0]?.sections[2]?.props.body,
      paragraph("We bake daily."),
    ],
    [
      "a page at its translated path, with redirects from its main-language path",
      { texts: [], paths: { about: "/about-us", home: "/home" } },
      () => {},
      (doc) => [doc.pages.map((page) => page.path), doc.site.redirects],
      [
        ["/", "/about-us"],
        [
          { from: "/about.html", to: "/about-us" },
          { from: "/om-oss", to: "/about-us" },
        ],
      ],
    ],
    [
      "the site's language and no further languages",
      { texts: [] },
      () => {},
      (doc) => [doc.site.locale, doc.site.languages, doc.translations],
      ["en-GB", undefined, undefined],
    ],
  ])("translates %s", (_name, translation, change, pick, expected) => {
    const doc = document(translation);
    change(doc);
    expect(pick(translateDocument(doc, "en-GB"))).toEqual(expected);
  });
});

describe("collectTexts", () => {
  it("lists a text once with every use and the strictest limits, and leaves out data fields", () => {
    const doc = document({ texts: [] });
    doc.pages[1]?.sections.push({
      id: "contact",
      type: "contact",
      props: { heading: "Om oss", phone: "+47 55 30 12 34", address: "Bryggen 1" },
    });
    const entries = collectTexts(doc);
    const about = entries.find((entry) => entry.source === "Om oss");
    expect(about?.uses.map((use) => use.field)).toEqual([
      "primaryAction.label",
      "title",
      "heading",
    ]);
    expect(about?.maxLength).toBe(120);
    expect(entries.map((entry) => entry.source)).not.toContain("Bryggen 1");
  });
});

describe("pruneTranslations", () => {
  it("keeps the texts in use, for live languages only when asked", () => {
    const doc = document({
      texts: [
        { source: "Om oss", value: "About us" },
        { source: "Gammel tekst", value: "Old text" },
      ],
    });
    doc.site.languages?.push({ locale: "nn-NO", live: false });
    expect(pruneTranslations(doc, { liveOnly: true }).translations).toEqual({
      "en-GB": { texts: [{ source: "Om oss", value: "About us" }] },
    });
  });
});
