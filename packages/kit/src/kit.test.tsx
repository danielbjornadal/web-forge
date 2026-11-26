import { defaultThemeTokens, type MediaRef, type RichTextDocument } from "@forge/schema";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RenderContext, type RenderContextValue } from "./context";
import { formatDate, formatNumber, formatPrice, formatTime, formatWeekday } from "./format";
import { Image } from "./image";
import { Link, type LinkTo } from "./link";
import { RichText } from "./rich-text";

const media: MediaRef[] = [
  {
    id: "photo",
    kind: "image",
    mime: "image/jpeg",
    width: 1600,
    height: 1200,
    alt: "Fresh bread",
    variants: [
      {
        format: "avif",
        width: 800,
        height: 600,
        byteSize: 1,
        storageKey: "sites/s/media/photo/w800.avif",
      },
      {
        format: "avif",
        width: 400,
        height: 300,
        byteSize: 1,
        storageKey: "sites/s/media/photo/w400.avif",
      },
      {
        format: "webp",
        width: 400,
        height: 300,
        byteSize: 1,
        storageKey: "sites/s/media/photo/w400.webp",
      },
      {
        format: "jpeg",
        width: 800,
        height: 600,
        byteSize: 1,
        storageKey: "sites/s/media/photo/w800.jpeg",
      },
    ],
  },
];

const context: RenderContextValue = {
  locale: "nb-NO",
  mode: "published",
  resolvePage: (id) => ({ home: "/", about: "/om-oss" })[id],
  resolvePath: (path) => path,
  resolveMedia(id) {
    const ref = media.find((m) => m.id === id);
    return (
      ref && { ...ref, url: (v) => `/_media/${id}/${v ? `w${v.width}.${v.format}` : "original"}` }
    );
  },
  formAction: (id) => `/_forge/forms/${id}`,
  currentPath: "/om-oss",
  today: "2026-11-26",
  renderedAt: 0,
  site: { name: "Test", templateId: "classic", theme: defaultThemeTokens, locale: "nb-NO" },
  theme: defaultThemeTokens,
};

const render = (node: ReactNode) =>
  renderToStaticMarkup(<RenderContext value={context}>{node}</RenderContext>);

describe("Link", () => {
  it.each<[string, LinkTo, string[], string[]]>([
    [
      "a page link to its path",
      { type: "page", pageId: "home", label: "Hjem" },
      ['href="/"'],
      ["target="],
    ],
    [
      "the current page with aria-current",
      { type: "page", pageId: "about", label: "Om" },
      ['href="/om-oss"', 'aria-current="page"'],
      [],
    ],
    [
      "an external link in a new tab with rel",
      { type: "url", href: "https://example.com", label: "Ex", newTab: true },
      ['target="_blank"', 'rel="noopener noreferrer"'],
      [],
    ],
    [
      "a missing page without an anchor",
      { type: "page", pageId: "gone", label: "Borte" },
      ["Borte"],
      ["<a", "href"],
    ],
  ])("renders %s", (_name, to, present, absent) => {
    const html = render(<Link to={to} />);
    for (const text of present) expect(html).toContain(text);
    for (const text of absent) expect(html).not.toContain(text);
  });
});

it("builds Image sources from the variants, smallest first", () => {
  const html = render(<Image image={{ mediaId: "photo" }} sizes="50vw" />);
  expect(html).toContain('srcSet="/_media/photo/w400.avif 400w, /_media/photo/w800.avif 800w"');
  expect(html).toContain('src="/_media/photo/w800.jpeg"');
  expect(html).toContain('width="1600"');
  expect(html).toContain('loading="lazy"');
});

it("leaves out RichText nodes outside the vocabulary", () => {
  const value = {
    type: "doc",
    content: [
      { type: "html", content: [{ type: "text", text: "<script>alert(1)</script>" }] },
      { type: "paragraph", content: [{ type: "text", text: "Hei", marks: [{ type: "script" }] }] },
    ],
  } as unknown as RichTextDocument;
  const html = render(<RichText value={value} />);
  expect(html).toContain("Hei");
  expect(html).not.toContain("alert");
});

it.each([
  ["time", () => formatTime("8:00"), "08:00"],
  ["midnight closing", () => formatTime("24:00"), "00:00"],
  ["numeric date in English", () => formatDate("2026-10-30", "en-GB"), "30.10.2026"],
  [
    "long date",
    () => formatDate("2026-10-30", "nb-NO", { style: "long", weekday: true }),
    "fredag 30. oktober 2026",
  ],
  [
    "long English date",
    () => formatDate("2026-10-30", "en-GB", { style: "long" }),
    "30 October 2026",
  ],
  ["Norwegian weekday", () => formatWeekday("saturday", "nb-NO"), "lørdag"],
  ["Nynorsk weekday", () => formatWeekday("saturday", "nn-NO"), "laurdag"],
  ["English weekday", () => formatWeekday("saturday", "en-GB", "short"), "Sat"],
  ["Norwegian number", () => formatNumber(1234.5, "nb-NO"), "1\u00a0234,5"],
  ["English number", () => formatNumber(1234.5, "en-GB"), "1,234.5"],
  ["Norwegian price", () => formatPrice(49.5, "nb-NO"), "kr\u00a049,50"],
  ["English price", () => formatPrice(1200, "en-GB", { currency: "GBP" }), "£1,200"],
])("formats %s", (_name, format, expected) => {
  expect(format()).toBe(expected);
});
