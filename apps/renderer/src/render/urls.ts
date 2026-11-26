import type { MediaVariant } from "@forge/schema";

/** Where a rendered page lives, for building its links. */
export type SiteUrls = {
  /** Scheme and host of canonical and social addresses: `https://bakeri.no`. */
  origin: string;
  /** Prefix of every site path: `""` when published, `/_preview/<token>` in preview. */
  basePath: string;
  /** Query added to page links, such as `?template=modern` in preview. */
  linkQuery: string;
};

/** The address of a site path (`/`, `/om-oss`) under the base path. */
export function sitePath(urls: SiteUrls, path: string, withQuery = true): string {
  const base = urls.basePath && path === "/" ? `${urls.basePath}/` : `${urls.basePath}${path}`;
  return withQuery ? `${base}${urls.linkQuery}` : base;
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
