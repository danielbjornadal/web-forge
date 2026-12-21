import { defaultThemeTokens, type MediaRef, type RichTextDocument } from "@forge/schema";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { encode } from "uqr";
import { describe, expect, it } from "vitest";
import {
  type CalcTerms,
  type CalcValues,
  calcOutputText,
  computeCalc,
  parseCalcTerms,
  readCalcOutput,
} from "./calc";
import { CalcInput, CalcOutput, Calculator } from "./calculator";
import { RenderContext, type RenderContextValue } from "./context";
import { readDataPath } from "./data";
import {
  formatDate,
  formatDateTime,
  formatNumber,
  formatPrice,
  formatTime,
  formatWeekday,
} from "./format";
import { Image } from "./image";
import { Link, type LinkTo } from "./link";
import { QrCode } from "./qr";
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
  ["German price", () => formatPrice(1234, "de-DE", { currency: "EUR" }), "1.234\u00a0€"],
  ["Swedish price", () => formatPrice(1234, "sv-SE", { currency: "SEK" }), "1\u00a0234\u00a0kr"],
  [
    "Spanish date with its weekday",
    () => formatDate("2026-10-30", "es-ES", { style: "long", weekday: true }),
    "viernes, 30 de octubre de 2026",
  ],
  [
    "Polish date",
    () => formatDate("2026-10-30", "pl-PL", { style: "long" }),
    "30 października 2026",
  ],
  ["French instant", () => formatDateTime("2026-12-03T13:30:00Z", "fr-FR"), "03.12.2026 à 14:30"],
  [
    "an instant in winter time",
    () => formatDateTime("2026-12-03T00:00:00.000Z", "nb-NO"),
    "03.12.2026 kl. 01:00",
  ],
  [
    "an instant in summer time past midnight",
    () => formatDateTime("2026-07-01T22:30:00Z", "en-GB"),
    "02.07.2026 00:30",
  ],
  [
    "the last minute before summer time",
    () => formatDateTime("2026-03-29T00:59:00Z", "nb-NO"),
    "29.03.2026 kl. 01:59",
  ],
  [
    "the start of summer time",
    () => formatDateTime("2026-03-29T01:00:00Z", "nb-NO"),
    "29.03.2026 kl. 03:00",
  ],
  [
    "the last minute of summer time",
    () => formatDateTime("2026-10-25T00:59:00Z", "nb-NO"),
    "25.10.2026 kl. 02:59",
  ],
  [
    "the end of summer time",
    () => formatDateTime("2026-10-25T01:00:00Z", "nb-NO"),
    "25.10.2026 kl. 02:00",
  ],
  ["an instant in Unix seconds", () => formatDateTime(1796507091, "en-GB"), "05.12.2026 22:44"],
  [
    "the Norwegian date of an instant",
    () => formatDateTime("2026-12-02T23:30:00Z", "nb-NO", { style: "long", time: false }),
    "3. desember 2026",
  ],
])("formats %s", (_name, format, expected) => {
  expect(format()).toBe(expected);
});

it("reads data paths through own properties only", () => {
  const value = { shop: { events: [{ seats: 7 }] } };
  expect(readDataPath(value, "shop.events.0.seats")).toBe(7);
  expect(readDataPath(value, "shop.toString")).toBeUndefined();
  expect(readDataPath(value, "shop.events.length")).toBeUndefined();
  expect(readDataPath(value, "shop.constructor.name")).toBeUndefined();
});

describe("calculators", () => {
  it.each<[string, CalcTerms, CalcValues, number, number | undefined]>([
    ["single terms", { hours: 950, visits: 450 }, { hours: 2, visits: 1 }, 0, 2350],
    ["a product of inputs on a base", { "length*width": 450 }, { length: 2, width: 3 }, 100, 2800],
    ["with an input missing", { hours: 950, visits: 450 }, { hours: 2 }, 0, undefined],
    ["with an input that is no number", { hours: 950 }, { hours: Number.NaN }, 0, undefined],
  ])("computes %s", (_name, terms, values, base, expected) => {
    expect(computeCalc(terms, values, base)).toBe(expected);
  });

  it.each<[string, unknown]>([
    ["an array", [1]],
    ["a key that is no input name", { "constructor()": 1 }],
    ["a factor that is no number", { hours: "950" }],
    ["more than 50", Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`x${i}`, 1]))],
  ])("refuses terms that are %s", (_name, terms) => {
    expect(parseCalcTerms(terms)).toBeUndefined();
  });

  it("fails the render for terms the site script would refuse", () => {
    expect(() =>
      render(
        <Calculator>
          <CalcOutput terms={{ "hours + 1": 950 }} />
        </Calculator>,
      ),
    ).toThrow(/CalcOutput/);
  });

  it("serves the result of its defaults, and the site script reads the same spec back", () => {
    const html = render(
      <Calculator defaults={{ ada: 1000 }}>
        <CalcInput name="ada" label="ADA" />
        <CalcOutput terms={{ ada: 1.5 }} base={2} decimals={1} />
      </Calculator>,
    );
    expect(html).toContain('value="1000"');
    expect(html).toContain(">1\u00a0502,0</output>");
    const attribute = (name: string) =>
      new RegExp(`${name}="([^"]*)"`).exec(html)?.[1]?.replaceAll("&quot;", '"');
    const spec = readCalcOutput({
      terms: attribute("data-calc-terms"),
      base: attribute("data-calc-base"),
      decimals: attribute("data-calc-decimals"),
    });
    expect(spec && calcOutputText(spec, { ada: 1000 }, "nb-NO")).toBe("1\u00a0502,0");
  });
});

describe("QrCode", () => {
  /** The modules the path covers, read back from its `M x y h run v1 h-run z` runs. */
  const darkModules = (html: string) => {
    const d = /<path d="([^"]*)"/.exec(html)?.[1] ?? "";
    const dark = new Set<string>();
    for (const [, x, y, run] of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g))
      for (let i = 0; i < Number(run); i++) dark.add(`${Number(x) + i},${y}`);
    return dark;
  };

  it("draws exactly the dark modules of the encoded value", () => {
    const value = "cf1app://oneapp.cloudflare.com/team?name=cardservices";
    const html = render(<QrCode value={value} label="Open the app" />);
    const { data, size } = encode(value, { ecc: "M", border: 4 });
    const expected = new Set<string>();
    data.forEach((row, y) => {
      row.forEach((on, x) => {
        if (on) expected.add(`${x},${y}`);
      });
    });
    expect(html).toContain(`viewBox="0 0 ${size} ${size}"`);
    expect(darkModules(html)).toEqual(expected);
  });

  it.each([
    ["an empty value", ""],
    ["a value too long for a QR code", "x".repeat(8000)],
  ])("renders nothing for %s", (_name, value) => {
    expect(render(<QrCode value={value} label="Code" />)).toBe("");
  });
});
