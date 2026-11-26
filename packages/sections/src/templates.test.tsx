import { RenderContext, type RenderContextValue } from "@forge/kit";
import {
  type FieldDef,
  type Fields,
  type Section,
  type SiteDocument,
  sectionTypeNames,
  sectionTypes,
  validateSiteDocument,
} from "@forge/schema";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SitePage } from "./page";
import { templates } from "./templates";

type Mode = "minimal" | "rich";

const richText = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "Overskrift" }] },
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Tekst med ", marks: [{ type: "bold" }] },
        {
          type: "text",
          text: "lenke",
          marks: [{ type: "link", attrs: { type: "page", pageId: "home" } }],
        },
        { type: "hardBreak" },
      ],
    },
    { type: "orderedList", content: [{ type: "listItem", content: [{ type: "paragraph" }] }] },
  ],
};

/** A valid value of a field: only what is required for `minimal`, every field filled in for `rich`. */
function sample(def: FieldDef, mode: Mode, name: string): unknown {
  switch (def.kind) {
    case "text":
      if (name === "url") return "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
      if (name === "recipient") return "post@example.no";
      return def.multiline
        ? "Første linje\nAndre linje"
        : `Eksempel ${name}`.slice(0, def.maxLength);
    case "richText":
      return richText;
    case "image":
      return { mediaId: "photo", alt: "Bilde" };
    case "file":
      return { mediaId: "menu-pdf" };
    case "link":
      return name.includes("secondary")
        ? { type: "url", href: "https://example.com", label: "Ekstern", newTab: true }
        : { type: "page", pageId: "home", label: "Hjem" };
    case "number":
      return def.max ?? def.min ?? 3;
    case "boolean":
      return true;
    case "select":
      return def.options[0]?.value;
    case "colour":
      return "#123456";
    case "collectionRef":
      return "collection";
    case "list": {
      const count = mode === "rich" ? Math.min(def.maxItems ?? 3, 3) : (def.minItems ?? 0);
      return Array.from({ length: count }, () => sample(def.of, mode, name));
    }
    case "group":
      return sampleProps(def.fields, mode);
  }
}

function sampleProps(fields: Fields, mode: Mode): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([, def]) => mode === "rich" || def.required)
      .map(([name, def]) => [name, sample(def, mode, name)]),
  );
}

function documentWith(section: Section, mode: Mode): SiteDocument {
  const rich = mode === "rich";
  const document = {
    site: {
      name: "Bakeriet",
      templateId: "classic",
      locale: "nb-NO",
      theme: templates.classic?.defaultTheme,
      ...(rich && {
        business: {
          name: "Bakeriet",
          address: { street: "Gata 1", postalCode: "5005", city: "Bergen", country: "NO" },
          phone: "+47 55 30 12 34",
          email: "hei@example.no",
          openingHours: {
            weekly: { monday: [{ opens: "08:00", closes: "16:00" }], sunday: [] },
            exceptions: [{ date: "2026-12-24", intervals: [], note: "Julaften" }],
          },
          socialLinks: [{ network: "instagram", url: "https://instagram.com/bakeriet" }],
        },
      }),
    },
    pages: [{ id: "home", path: "/", title: "Hjem", sections: [section] }],
    collections: [],
    items: [],
    media: [
      {
        id: "photo",
        kind: "image",
        mime: "image/jpeg",
        width: 1200,
        height: 800,
        variants: [
          {
            format: "webp",
            width: 800,
            height: 533,
            byteSize: 1,
            storageKey: "sites/s/media/photo/w800.webp",
          },
        ],
      },
      {
        id: "menu-pdf",
        kind: "document",
        mime: "application/pdf",
        filename: "meny.pdf",
        byteSize: 120_000,
      },
    ],
    customSections: [],
  };
  const result = validateSiteDocument(document);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.document;
}

function context(document: SiteDocument, mode: RenderContextValue["mode"]): RenderContextValue {
  return {
    locale: document.site.locale,
    mode,
    resolvePage: (id) => (id === "home" ? "/" : undefined),
    resolvePath: (path) => path,
    resolveMedia(id) {
      const ref = document.media.find((m) => m.id === id);
      return ref && { ...ref, url: () => `/_media/${id}/original` };
    },
    formAction: (id) => `/_forge/forms/${id}`,
    currentPath: "/",
    today: "2026-11-26",
    renderedAt: 0,
    site: document.site,
    theme: document.site.theme,
  };
}

const cases = Object.values(templates).flatMap((template) =>
  sectionTypeNames.flatMap((type) =>
    sectionTypes[type].variants.flatMap((variant) =>
      (["minimal", "rich"] as const).map((mode) => [template.id, type, variant.id, mode] as const),
    ),
  ),
);

it.each(cases)("%s renders %s (%s) with %s props", (templateId, type, variant, mode) => {
  const template = templates[templateId];
  if (!template) throw new Error(templateId);
  const section = {
    id: "s1",
    type,
    variant,
    props: sampleProps(sectionTypes[type].fields, mode),
  } as Section;
  const document = documentWith(section, mode);
  const page = document.pages[0];
  if (!page) throw new Error("No page");
  for (const renderMode of ["published", "preview"] as const)
    expect(() =>
      renderToStaticMarkup(
        <RenderContext value={context(document, renderMode)}>
          <SitePage template={template} document={document} page={page} />
        </RenderContext>,
      ),
    ).not.toThrow();
});
