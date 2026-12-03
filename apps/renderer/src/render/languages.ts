import {
  localeInfo,
  localeOfPrefix,
  type SiteDocument,
  type SiteLocale,
  translateDocument,
} from "@forge/schema";
import { type SiteUrls, sitePath } from "./urls";

/** The page being rendered in one of the site's languages. */
export type PageLanguage = {
  locale: SiteLocale;
  /** The language's own name, such as `English`. */
  name: string;
  /** The page's address in it, for links. */
  href: string;
  /** Its canonical address, for `hreflang` and the sitemap. */
  url: string;
  current: boolean;
};

/**
 * The language a request path is in: a further language the site serves, by its prefix
 * (`/en/about-us` is `/about-us` in English), or the main language, with the path as it is.
 */
export function languageOfPath(
  path: string,
  served: readonly SiteLocale[],
): { locale: SiteLocale | undefined; rest: string } {
  const [, first = "", ...more] = path.split("/");
  const locale = localeOfPrefix(first);
  if (locale && served.includes(locale)) return { locale, rest: `/${more.join("/")}` };
  return { locale: undefined, rest: path };
}

const translated = new WeakMap<SiteDocument, Map<SiteLocale, SiteDocument>>();

/** The document in a further language, built once per document and language. */
export function inLanguage(document: SiteDocument, locale: SiteLocale): SiteDocument {
  let byLocale = translated.get(document);
  if (!byLocale) {
    byLocale = new Map();
    translated.set(document, byLocale);
  }
  let result = byLocale.get(locale);
  if (!result) {
    result = translateDocument(document, locale);
    byLocale.set(locale, result);
  }
  return result;
}

/**
 * The page with `pageId` in the main language and every further language served, each at its
 * address in that language; the home page in each for a page the document lacks, such as
 * the not-found page. Empty when the site serves only its main language.
 */
export function pageLanguages(
  document: SiteDocument,
  served: readonly SiteLocale[],
  pageId: string,
  current: SiteLocale | undefined,
  urls: SiteUrls,
): PageLanguage[] {
  if (served.length === 0) return [];
  const main = document.site.locale;
  return [main, ...served].map((locale) => {
    const further = locale === main ? undefined : locale;
    const shown = further ? inLanguage(document, further) : document;
    const page =
      shown.pages.find((p) => p.id === pageId) ?? shown.pages.find((p) => p.path === "/");
    const path = page?.path ?? "/";
    const at = { ...urls, locale: further };
    return {
      locale,
      name: localeInfo[locale].name,
      href: sitePath(at, path),
      url: `${urls.origin}${sitePath({ ...at, basePath: "" }, path, false)}`,
      current: further === current,
    };
  });
}
