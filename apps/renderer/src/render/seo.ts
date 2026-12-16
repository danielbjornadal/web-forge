import type { MediaRef, MediaVariant, Page, SiteDocument, Weekday } from "@forge/schema";
import { localeInfo, weekdays } from "@forge/schema";
import { escapeHtml, jsonForScript } from "./html";
import type { PageLanguage } from "./languages";
import { mediaPath, type SiteUrls, sitePath } from "./urls";

const schemaDays: Record<Weekday, string> = {
  monday: "Monday",
  tuesday: "Tuesday",
  wednesday: "Wednesday",
  thursday: "Thursday",
  friday: "Friday",
  saturday: "Saturday",
  sunday: "Sunday",
};

/**
 * The page's title through the site's title template (`%s | <site name>` without
 * one). A title that already names the business, holding the site's name or the
 * template's own text (`Nilsen Elektro` of `%s | Nilsen Elektro`), is used as it is.
 */
export function pageTitle(document: SiteDocument, page: Page): string {
  const template = document.site.seo?.titleTemplate ?? `%s | ${document.site.name}`;
  const ownText = template.replace("%s", " ").replace(/^[\s|·•–—:,-]+|[\s|·•–—:,-]+$/gu, "");
  const named = [document.site.name.trim(), ownText].some((name) => holdsWords(page.title, name));
  return named ? page.title : template.replace("%s", page.title);
}

/** Whether `text` holds `words` as whole words, ignoring case: `Elektro` is not in `Elektriker`. */
function holdsWords(text: string, words: string): boolean {
  if (words.length === 0) return false;
  const escaped = words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

const jpegOrPng = (mime: string) => mime === "image/jpeg" || mime === "image/png";

/**
 * The best file of an image for link previews: a JPEG or PNG variant of at most 1600
 * pixels, else a JPEG or PNG original, else a WebP variant of at most 1600 pixels,
 * else the original. Link preview crawlers read JPEG and PNG everywhere, WebP mostly
 * and AVIF hardly.
 */
function socialImage(urls: SiteUrls, media: MediaRef) {
  const widest = (formats: MediaVariant["format"][]) =>
    (media.variants ?? [])
      .filter((v) => formats.includes(v.format) && v.width <= 1600)
      .sort((a, b) => b.width - a.width)[0];
  const variant = widest(["jpeg", "png"]) ?? (jpegOrPng(media.mime) ? undefined : widest(["webp"]));
  return {
    url: `${urls.origin}${mediaPath(urls, media.id, variant)}`,
    width: variant?.width ?? media.width,
    height: variant?.height ?? media.height,
  };
}

/** The media item of the site's favicon, when the document has it and it is an image. */
export function faviconMedia(document: SiteDocument): MediaRef | undefined {
  const favicon = document.site.favicon;
  const media = favicon && document.media.find((m) => m.id === favicon.mediaId);
  return media?.kind === "image" ? media : undefined;
}

/**
 * Icon links for the site's favicon, all to its original file: an SVG as it is, any
 * other image with its type and size, and a PNG or JPEG of at least 180 pixels also
 * as the `apple-touch-icon` for home screens.
 */
function iconLinks(document: SiteDocument, urls: SiteUrls): string[] {
  const media = faviconMedia(document);
  if (!media) return [];
  const href = escapeHtml(mediaPath(urls, media.id));
  const type = escapeHtml(media.mime);
  if (media.mime === "image/svg+xml") return [`<link rel="icon" type="${type}" href="${href}">`];
  const sizes = media.width && media.height ? ` sizes="${media.width}x${media.height}"` : "";
  return [
    `<link rel="icon" type="${type}"${sizes} href="${href}">`,
    ...(jpegOrPng(media.mime) && (media.width ?? 0) >= 180
      ? [`<link rel="apple-touch-icon"${sizes} href="${href}">`]
      : []),
  ];
}

function localBusiness(document: SiteDocument, urls: SiteUrls, image: string | undefined) {
  const business = document.site.business;
  if (!business) return undefined;
  const hours = business.openingHours;
  const groups = new Map<string, { opens: string; closes: string; days: string[] }>();
  for (const day of weekdays)
    for (const interval of hours?.weekly[day] ?? []) {
      const key = `${interval.opens}-${interval.closes}`;
      const group = groups.get(key) ?? { ...interval, days: [] };
      group.days.push(schemaDays[day]);
      groups.set(key, group);
    }
  const address = business.address;
  return {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    name: business.name ?? document.site.name,
    url: `${urls.origin}/`,
    ...(document.site.seo?.description && { description: document.site.seo.description }),
    ...(image && { image }),
    ...(business.phone && { telephone: business.phone }),
    ...(business.email && { email: business.email }),
    ...(address && {
      address: {
        "@type": "PostalAddress",
        streetAddress: address.street,
        postalCode: address.postalCode,
        addressLocality: address.city,
        ...(address.country && { addressCountry: address.country }),
      },
    }),
    ...(groups.size > 0 && {
      openingHoursSpecification: [...groups.values()].map((group) => ({
        "@type": "OpeningHoursSpecification",
        dayOfWeek: group.days,
        opens: group.opens,
        closes: group.closes === "24:00" ? "23:59" : group.closes,
      })),
    }),
    ...(business.socialLinks?.length && { sameAs: business.socialLinks.map((link) => link.url) }),
  };
}

/** The search and link-preview tags of a page's `<head>`. */
export function seoHead(input: {
  document: SiteDocument;
  page: Page;
  /** `origin` is the canonical origin: the primary domain when the site has one. */
  urls: SiteUrls;
  noindex: boolean;
  /** The page in each of the site's languages, main language first; empty for a site in one language. */
  languages: readonly PageLanguage[];
}): string {
  const { document, page, urls, languages } = input;
  const site = document.site;
  const title = pageTitle(document, page);
  const description = page.description ?? site.seo?.description;
  const canonical = `${urls.origin}${sitePath({ ...urls, basePath: "" }, page.path, false)}`;
  const imageValue = site.seo?.socialImage;
  const imageRef = imageValue && document.media.find((m) => m.id === imageValue.mediaId);
  const image = imageRef?.kind === "image" ? socialImage(urls, imageRef) : undefined;
  const alt = imageValue?.alt ?? imageRef?.alt;

  const tags = [
    `<title>${escapeHtml(title)}</title>`,
    description && `<meta name="description" content="${escapeHtml(description)}">`,
    input.noindex && `<meta name="robots" content="noindex, nofollow">`,
    `<link rel="canonical" href="${escapeHtml(canonical)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${escapeHtml(site.name)}">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    description && `<meta property="og:description" content="${escapeHtml(description)}">`,
    `<meta property="og:url" content="${escapeHtml(canonical)}">`,
    `<meta property="og:locale" content="${localeInfo[site.locale].ogLocale}">`,
    ...languages
      .filter((language) => language.locale !== site.locale)
      .map(
        (language) =>
          `<meta property="og:locale:alternate" content="${localeInfo[language.locale].ogLocale}">`,
      ),
    ...languages.map(
      (language) =>
        `<link rel="alternate" hreflang="${language.locale}" href="${escapeHtml(language.url)}">`,
    ),
    ...(languages[0]
      ? [`<link rel="alternate" hreflang="x-default" href="${escapeHtml(languages[0].url)}">`]
      : []),
    image && `<meta property="og:image" content="${escapeHtml(image.url)}">`,
    image?.width && `<meta property="og:image:width" content="${image.width}">`,
    image?.height && `<meta property="og:image:height" content="${image.height}">`,
    image && alt && `<meta property="og:image:alt" content="${escapeHtml(alt)}">`,
    `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">`,
    `<meta name="theme-color" content="${escapeHtml(site.theme.colours.primary)}">`,
    ...iconLinks(document, urls),
  ];
  if (page.path === "/") {
    const business = localBusiness(document, urls, image?.url);
    if (business)
      tags.push(`<script type="application/ld+json">${jsonForScript(business)}</script>`);
  }
  return tags.filter(Boolean).join("\n");
}
