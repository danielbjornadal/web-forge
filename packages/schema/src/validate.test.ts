import { describe, expect, it } from "vitest";
import { f } from "./fields";
import type { SiteLocale } from "./locales";
import { type SiteDocument, siteFilePathSchema } from "./site";
import { defaultThemeTokens } from "./theme";
import { type IssueCode, validateSiteDocument } from "./validate";

function baseDocument(): SiteDocument {
  return {
    site: { name: "Bakeriet", templateId: "classic", theme: defaultThemeTokens, locale: "nb-NO" },
    pages: [
      {
        id: "home",
        path: "/",
        title: "Hjem",
        sections: [
          {
            id: "hero",
            type: "hero",
            variant: "split",
            props: {
              heading: "Ferskt brød hver dag",
              image: { mediaId: "m1" },
              primaryAction: { type: "page", pageId: "about", label: "Om oss" },
            },
          },
        ],
      },
      { id: "about", path: "/om-oss", title: "Om oss", sections: [] },
    ],
    collections: [],
    items: [],
    media: [{ id: "m1", kind: "image", mime: "image/jpeg" }],
    customSections: [],
  };
}

type Mutation = (doc: SiteDocument) => void;

const hero = (doc: SiteDocument) => {
  const section = doc.pages[0]?.sections[0];
  if (!section) throw new Error("base document has no hero");
  return section;
};

const nameFields = { name: f.text({ label: "Name" }) };
const collection = (id: string, slug: string) => ({ id, slug, name: slug, fields: nameFields });
const customSection = (slug: string) => ({ slug, name: slug, fields: nameFields });

describe("validateSiteDocument", () => {
  it("accepts a valid document and fills in field defaults", () => {
    const doc = baseDocument();
    doc.pages[1]?.sections.push({ id: "map", type: "map", props: {} });
    const result = validateSiteDocument(doc);
    expect(result.ok).toBe(true);
    expect(result.ok && result.document.pages[1]?.sections[0]?.props).toEqual({ zoom: 15 });
  });

  it("leaves the input unchanged when validation fails", () => {
    const doc = baseDocument();
    doc.pages[1]?.sections.push({ id: "map", type: "map", props: {} });
    doc.media.push({ id: "m1", kind: "image", mime: "image/png" });
    const before = structuredClone(doc);
    expect(validateSiteDocument(doc).ok).toBe(false);
    expect(doc).toStrictEqual(before);
  });

  it.each<[IssueCode, Mutation, (string | number)[], SiteLocale?]>([
    [
      "duplicate_id",
      (doc) => {
        doc.collections = [collection("c1", "news"), collection("c1", "events")];
      },
      ["collections", 1, "id"],
    ],
    [
      "duplicate_slug",
      (doc) => {
        doc.collections = [collection("c1", "news"), collection("c2", "news")];
      },
      ["collections", 1, "slug"],
    ],
    [
      "duplicate_id",
      (doc) => {
        doc.media.push({ id: "m1", kind: "image", mime: "image/png" });
      },
      ["media", 1, "id"],
    ],
    [
      "duplicate_slug",
      (doc) => {
        doc.customSections = [customSection("price-board"), customSection("price-board")];
      },
      ["customSections", 1, "slug"],
    ],
    [
      "duplicate_path",
      (doc) => {
        if (doc.pages[1]) doc.pages[1].path = "/";
      },
      ["pages", 1, "path"],
    ],
    [
      "duplicate_path",
      (doc) => {
        doc.site.files = [
          { path: "/ads.txt", mediaId: "m1" },
          { path: "/ads.txt", mediaId: "m1" },
        ];
      },
      ["site", "files", 1, "path"],
    ],
    [
      "duplicate_path",
      (doc) => {
        doc.site.redirects = [{ from: "/ads.txt", to: "/" }];
        doc.site.files = [{ path: "/ads.txt", mediaId: "m1" }];
      },
      ["site", "files", 0, "path"],
    ],
    [
      "dangling_media_ref",
      (doc) => {
        doc.site.files = [{ path: "/.well-known/security.txt", mediaId: "m2" }];
      },
      ["site", "files", 0, "mediaId"],
    ],
    [
      "unknown_section_type",
      (doc) => {
        hero(doc).type = "custom:price-board";
      },
      ["pages", 0, "sections", 0, "type"],
    ],
    [
      "unknown_variant",
      (doc) => {
        hero(doc).variant = "diagonal";
      },
      ["pages", 0, "sections", 0, "variant"],
    ],
    [
      "invalid_props",
      (doc) => {
        hero(doc).props.heading = "";
      },
      ["pages", 0, "sections", 0, "props", "heading"],
    ],
    [
      "invalid_props",
      (doc) => {
        doc.pages[1]?.sections.push({
          id: "contact",
          type: "contact",
          props: { recipient: "post at bakeriet.no" },
        });
      },
      ["pages", 1, "sections", 0, "props", "recipient"],
    ],
    [
      "dangling_page_link",
      (doc) => {
        doc.pages.pop();
      },
      ["pages", 0, "sections", 0, "props", "primaryAction"],
    ],
    [
      "dangling_media_ref",
      (doc) => {
        doc.media = [];
      },
      ["pages", 0, "sections", 0, "props", "image"],
    ],
    [
      "dangling_data_ref",
      (doc) => {
        doc.customSections = [
          {
            slug: "availability",
            name: "Availability",
            fields: { figure: f.dataRef({ label: "Figure" }) },
          },
        ];
        doc.dataSources = [
          {
            slug: "events",
            name: "Events",
            url: "https://example.com/events",
            refreshSeconds: 300,
          },
        ];
        doc.pages[1]?.sections.push({
          id: "availability",
          type: "custom:availability",
          props: { figure: { source: "bookings", path: "available_today" } },
        });
      },
      ["pages", 1, "sections", 0, "props", "figure"],
    ],
    [
      "missing_home_page",
      (doc) => {
        if (doc.pages[0]) doc.pages[0].path = "/hjem";
      },
      ["pages"],
    ],
    [
      "invalid_document",
      (doc) => {
        if (doc.pages[1]) doc.pages[1].path = "/Om Oss/";
      },
      ["pages", 1, "path"],
    ],
    [
      "duplicate_language",
      (doc) => {
        doc.site.languages = [{ locale: "nb-NO", live: true }];
      },
      ["site", "languages", 0, "locale"],
    ],
    [
      "language_prefix_taken",
      (doc) => {
        doc.site.languages = [{ locale: "en-GB", live: false }];
        if (doc.pages[1]) doc.pages[1].path = "/en";
      },
      ["pages", 1, "path"],
    ],
    [
      "invalid_props",
      (doc) => {
        doc.site.languages = [{ locale: "en-GB", live: true }];
        doc.translations = {
          "en-GB": { texts: [{ source: "Ferskt brød hver dag", value: "Fresh ".repeat(30) }] },
        };
      },
      ["pages", 0, "sections", 0, "props", "heading"],
      "en-GB",
    ],
    [
      "duplicate_path",
      (doc) => {
        doc.site.languages = [{ locale: "en-GB", live: true }];
        doc.pages.push({ id: "contact", path: "/kontakt", title: "Kontakt", sections: [] });
        doc.translations = { "en-GB": { texts: [], paths: { about: "/info", contact: "/info" } } };
      },
      ["pages", 2, "path"],
      "en-GB",
    ],
  ])("reports %s", (code, mutate, path, locale?: SiteLocale) => {
    const doc = baseDocument();
    mutate(doc);
    const result = validateSiteDocument(doc);
    expect(result.ok).toBe(false);
    expect(result.issues).toContainEqual(
      expect.objectContaining({ code, path, ...(locale && { locale }) }),
    );
  });
});

describe("siteFilePathSchema", () => {
  it.each([
    ["/ads.txt", true],
    ["/.well-known/security.txt", true],
    ["/data/opening-hours.json", true],
    ["/about", false],
    ["/files/../secret.txt", false],
    ["/.env", false],
    ["/robots.txt", false],
    ["/Sitemap.xml", false],
    ["/_media/m1/original.png", false],
    ["/.well-known/acme-challenge/token.txt", false],
  ])("%s accepted: %s", (path, accepted) => {
    expect(siteFilePathSchema.safeParse(path).success).toBe(accepted);
  });
});
