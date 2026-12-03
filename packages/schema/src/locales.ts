/**
 * A language sites are written in: the first path segment of its pages on a site that is
 * also in other languages (`/en/about-us`), its own name, and its Open Graph locale.
 */
export type LocaleInfo = { prefix: string; name: string; ogLocale: string };

/** Every language a site can have. Each has interface text in `@forge/sections` and formats in `@forge/kit`. */
export const localeInfo = {
  "nb-NO": { prefix: "nb", name: "Norsk bokmål", ogLocale: "nb_NO" },
  "nn-NO": { prefix: "nn", name: "Norsk nynorsk", ogLocale: "nn_NO" },
  "en-GB": { prefix: "en", name: "English", ogLocale: "en_GB" },
} as const satisfies Record<string, LocaleInfo>;

export type SiteLocale = keyof typeof localeInfo;

export const siteLocales = Object.keys(localeInfo) as [SiteLocale, ...SiteLocale[]];

/** The language whose prefix a path segment is, such as `en`; undefined for any other segment. */
export function localeOfPrefix(segment: string): SiteLocale | undefined {
  return siteLocales.find((locale) => localeInfo[locale].prefix === segment);
}
