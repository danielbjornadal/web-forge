import {
  type MediaRef,
  type MediaVariant,
  type SiteDocument,
  validateSiteDocument,
} from "@forge/schema";
import { expect, it } from "vitest";
import { demoDocument } from "../../../../packages/db/src/seed/demo-content";
import { pageTitle, seoHead } from "./seo";

const seeded = validateSiteDocument(demoDocument({ home: "page-home", about: "page-about" }));
if (!seeded.ok) throw new Error("The seeded document is invalid");

/** An image as the media service stores it: AVIF and WebP variants at each width up to its own. */
function image(id: string, mime: string, width: number): MediaRef {
  const variants: MediaVariant[] = [480, 960, 1600, 2400]
    .filter((w) => w <= width)
    .flatMap((w) =>
      (["avif", "webp"] as const).map((format) => ({
        format,
        width: w,
        height: w,
        byteSize: 1,
        storageKey: `sites/s/media/${id}/w${w}.${format}`,
      })),
    );
  return { id, kind: "image", mime, width, height: width, variants };
}

const headWith = (site: Partial<SiteDocument["site"]>, media: MediaRef) => {
  const base = seeded.document;
  const document = { ...base, site: { ...base.site, ...site }, media: [...base.media, media] };
  return seoHead({
    document,
    page: { id: "page", path: "/om", title: "Om oss", sections: [] },
    urls: { origin: "https://bakeri.no", basePath: "", linkQuery: "" },
    noindex: false,
    languages: [],
  });
};

it("links a PNG favicon's original as the icon and the home-screen icon", () => {
  const head = headWith({ favicon: { mediaId: "icon" } }, image("icon", "image/png", 256));
  const links = [...head.matchAll(/<link rel="([^"]*icon)"([^>]*)>/g)].map(([, rel, rest]) => ({
    rel,
    sizes: rest?.match(/sizes="([^"]+)"/)?.[1],
    href: rest?.match(/href="([^"]+)"/)?.[1],
  }));
  expect(links).toEqual([
    { rel: "icon", sizes: "256x256", href: "/_media/icon/original" },
    { rel: "apple-touch-icon", sizes: "256x256", href: "/_media/icon/original" },
  ]);
});

it.each([
  ["a JPEG original", "image/jpeg", "https://bakeri.no/_media/photo/original"],
  ["an AVIF original", "image/avif", "https://bakeri.no/_media/photo/w1600.webp"],
])("shares %s of a photo as a file link previews read", (_name, mime, expected) => {
  const head = headWith({ seo: { socialImage: { mediaId: "photo" } } }, image("photo", mime, 3000));
  expect(head.match(/<meta property="og:image" content="([^"]+)">/)?.[1]).toBe(expected);
});

it.each<[string, string | undefined, string, string]>([
  [
    "Nilsen Elektro Installasjon AS",
    "%s | Nilsen Elektro",
    "Nilsen Elektro – elektriker i Mo i Rana",
    "Nilsen Elektro – elektriker i Mo i Rana",
  ],
  ["Nilsen Elektro Installasjon AS", "%s | Nilsen Elektro", "Hjem", "Hjem | Nilsen Elektro"],
  ["Nilsen Elektro Installasjon AS", "%s | Nilsen Elektro", "Om oss", "Om oss | Nilsen Elektro"],
  [
    "Zikk Zaks",
    "%s | Zikk Zaks frisør",
    "Zikk Zaks – dame- og herrefrisør i Mo i Rana",
    "Zikk Zaks – dame- og herrefrisør i Mo i Rana",
  ],
  ["Husfred AS", undefined, "HUSFRED AS – snekker i Mo", "HUSFRED AS – snekker i Mo"],
  ["Husfred AS", undefined, "Kontakt", "Kontakt | Husfred AS"],
  ["Elektro AS", "%s | Elektro", "Elektroinstallasjon i Mo", "Elektroinstallasjon i Mo | Elektro"],
])("titles a page of %s with template %s: %s", (name, titleTemplate, title, expected) => {
  const document = {
    ...seeded.document,
    site: { ...seeded.document.site, name, seo: titleTemplate ? { titleTemplate } : undefined },
  };
  expect(pageTitle(document, { id: "page", path: "/", title, sections: [] })).toBe(expected);
});
