import { RenderContext, type RenderContextValue } from "@forge/kit";
import {
  type FieldDef,
  type Fields,
  type Section,
  type SectionType,
  type SiteDocument,
  sectionTypeNames,
  sectionTypes,
  validateSiteDocument,
} from "@forge/schema";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { nb } from "./messages/nb";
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
    case "dataRef":
      return { source: "bookings", path: "price_ore" };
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

function documentWith(sections: Section[], mode: Mode): SiteDocument {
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
    pages: [{ id: "home", path: "/", title: "Hjem", sections }],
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
    dataSources: [
      {
        slug: "bookings",
        name: "Bookings",
        url: "https://bookings.example/api",
        refreshSeconds: 300,
      },
    ],
  };
  const result = validateSiteDocument(document);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.document;
}

const bookingData = {
  bookings: {
    value: {
      price_ore: "129900",
      available_today: 4,
      updatedAt: "2026-12-03T14:30:07.553Z",
      events: [{ startsAt: "2026-12-03T00:00:00.000Z" }],
    },
    fetchedAt: "2026-12-03T14:31:00.000Z",
  },
};

const reviews: RenderContextValue["reviews"] = {
  moderated: true,
  items: [
    { rating: 5, comment: "Første linje\nAndre linje", author: "Kari N.", month: "2026-11" },
    { rating: 3, comment: "Helt greit", month: "2026-10" },
  ],
};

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
    data: bookingData,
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
  const document = documentWith([section], mode);
  const page = document.pages[0];
  if (!page) throw new Error("No page");
  for (const renderMode of ["published", "preview"] as const)
    expect(() =>
      renderToStaticMarkup(
        <RenderContext
          value={{ ...context(document, renderMode), ...(mode === "rich" && { reviews }) }}
        >
          <SitePage template={template} document={document} page={page} />
        </RenderContext>,
      ),
    ).not.toThrow();
});

function sectionOf(id: string, type: SectionType, props: Record<string, unknown> = {}): Section {
  return { id, type, props: { ...sampleProps(sectionTypes[type].fields, "minimal"), ...props } };
}

/** The last column names a section whose heading is emptied after validation, as an invalid draft in preview. */
it.each<[string, Section[], string, string?]>([
  [
    "a hero below a text section",
    [
      sectionOf("a", "text", { heading: "Om oss" }),
      sectionOf("b", "hero", { heading: "Velkommen" }),
    ],
    "Velkommen",
  ],
  [
    "a contact section first",
    [
      sectionOf("a", "contact", { heading: "Kontakt oss" }),
      sectionOf("b", "faq", { heading: "Spørsmål" }),
    ],
    "Kontakt oss",
  ],
  [
    "a text section first",
    [
      sectionOf("a", "text", { heading: "Historien vår" }),
      sectionOf("b", "services", { heading: "Tjenester" }),
    ],
    "Historien vår",
  ],
  [
    "a text section without a heading first",
    [sectionOf("a", "text"), sectionOf("b", "services", { heading: "Tjenester" })],
    "Tjenester",
  ],
  [
    "a reviews section without reviews first",
    [
      sectionOf("a", "reviews", { heading: "Omtaler" }),
      sectionOf("b", "services", { heading: "Tjenester" }),
    ],
    "Tjenester",
  ],
  [
    "a hero whose props are invalid",
    [
      sectionOf("a", "hero", { heading: "Velkommen" }),
      sectionOf("b", "contact", { heading: "Kontakt oss" }),
    ],
    "Kontakt oss",
    "a",
  ],
])("gives a page with %s exactly one h1", (_name, sections, expected, broken) => {
  const document = documentWith(sections, "minimal");
  const page = document.pages[0];
  const invalid = page?.sections.find((section) => section.id === broken);
  if (invalid) invalid.props = { ...invalid.props, heading: "" };
  const template = templates.classic;
  if (!page || !template) throw new Error("No page or template");
  const html = renderToStaticMarkup(
    <RenderContext value={context(document, "published")}>
      <SitePage template={template} document={document} page={page} />
    </RenderContext>,
  );
  const headings = [...html.matchAll(/<h1\b[^>]*>(.*?)<\/h1>/g)].map((match) => match[1]);
  expect(headings).toEqual([expected]);
});

it.each<[string, Record<string, unknown>, string]>([
  [
    "a large amount sent as a string, divided, with a unit",
    {
      value: { source: "bookings", path: "price_ore" },
      divideBy: 100,
      decimals: 0,
      suffix: "kr",
    },
    "1\u00a0299\u00a0kr",
  ],
  [
    "an instant in Norwegian time",
    { value: { source: "bookings", path: "events.0.startsAt" }, format: "dateTime" },
    "03.12.2026 kl. 01:00",
  ],
  ["the length of a list", { value: { source: "bookings", path: "events" }, format: "count" }, "1"],
  [
    "the fallback for a value the source lacks",
    { value: { source: "bookings", path: "phone" }, fallback: "Ikke oppgitt" },
    "Ikke oppgitt",
  ],
  [
    "a dash for a value that is not a number",
    { value: { source: "bookings", path: "events" } },
    "–",
  ],
])("shows %s in key figures", (_name, figure, expected) => {
  const document = documentWith(
    [sectionOf("k", "keyFigures", { items: [{ label: "Tall", ...figure }] })],
    "minimal",
  );
  const page = document.pages[0];
  const template = templates.classic;
  if (!page || !template) throw new Error("No page or template");
  const html = renderToStaticMarkup(
    <RenderContext value={context(document, "published")}>
      <SitePage template={template} document={document} page={page} />
    </RenderContext>,
  );
  const shown = /<dd[^>]*>(.*?)<\/dd>/.exec(html)?.[1];
  expect(shown).toBe(expected);
});

it.each<[string, string | undefined, string]>([
  ["its own message", "Stengt for i år.\nGod jul!", "Stengt for i år.\nGod jul!"],
  ["the standard text without a message", undefined, nb.booking.closed],
  ["the standard text for a blank message", "  ", nb.booking.closed],
])("gives the booking script %s for closed booking", (_name, closedMessage, expected) => {
  const document = documentWith([sectionOf("b", "booking")], "minimal");
  const page = document.pages[0];
  const template = templates.classic;
  if (!page?.sections[0] || !template) throw new Error("No section or template");
  page.sections[0].props = { ...page.sections[0].props, closedMessage };
  const booking = { action: (id: string) => `/_forge/booking/${id}` };
  const html = renderToStaticMarkup(
    <RenderContext value={{ ...context(document, "published"), booking }}>
      <SitePage template={template} document={document} page={page} />
    </RenderContext>,
  );
  const texts = /data-texts="([^"]*)"/.exec(html)?.[1]?.replaceAll("&quot;", '"') ?? "{}";
  expect(JSON.parse(texts).closed).toBe(expected);
  // Whether booking is open is unknown until the site answers.
  expect(/<noscript>(.*?)<\/noscript>/s.exec(html)?.[1]).toContain(nb.booking.closed);
});
