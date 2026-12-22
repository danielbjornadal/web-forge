import { localeInfo, type MediaVariant, prefixedPath, type SiteLocale } from "@forge/schema";

/** Where a rendered page lives, for building its links. */
export type SiteUrls = {
  /** Scheme and host of canonical and social addresses: `https://bakeri.no`. */
  origin: string;
  /** Prefix of every site path: `""` when published, `/_preview/<token>` in preview. */
  basePath: string;
  /** Query added to page links, such as `?template=modern` in preview. */
  linkQuery: string;
  /** A further language of the site: its pages are under its prefix, `/en/about-us`. */
  locale?: SiteLocale | undefined;
};

/** The address of a site path (`/`, `/om-oss`) under the base path, and the language prefix when there is one. */
export function sitePath(urls: SiteUrls, path: string, withQuery = true): string {
  const localized = urls.locale ? prefixedPath(urls.locale, path) : path;
  const base =
    urls.basePath && localized === "/" ? `${urls.basePath}/` : `${urls.basePath}${localized}`;
  return withQuery ? `${base}${urls.linkQuery}` : base;
}

/** The address contact forms of a page post to: under the base path and the language prefix. */
export function formPath(urls: SiteUrls, sectionId: string): string {
  const prefix = urls.locale ? `/${localeInfo[urls.locale].prefix}` : "";
  return `${urls.basePath}${prefix}/_forge/forms/${encodeURIComponent(sectionId)}`;
}

/** The address a booking section's script asks and books at: under the base path and the language prefix. */
export function bookingPath(urls: SiteUrls, sectionId: string): string {
  const prefix = urls.locale ? `/${localeInfo[urls.locale].prefix}` : "";
  return `${urls.basePath}${prefix}/_forge/booking/${encodeURIComponent(sectionId)}`;
}

/** The file name of a media variant in its address: `w800.avif`, or `original`. */
export function mediaFileName(variant?: Pick<MediaVariant, "width" | "format">): string {
  return variant ? `w${variant.width}.${variant.format}` : "original";
}

export function mediaPath(
  urls: SiteUrls,
  mediaId: string,
  variant?: Pick<MediaVariant, "width" | "format">,
): string {
  return `${urls.basePath}/_media/${encodeURIComponent(mediaId)}/${mediaFileName(variant)}`;
}
