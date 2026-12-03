import type { SiteLocale } from "@forge/schema";
import { da } from "./da";
import { de } from "./de";
import { en } from "./en";
import { es } from "./es";
import { fr } from "./fr";
import { nb } from "./nb";
import { nn } from "./nn";
import { pl } from "./pl";
import { sv } from "./sv";
import type { LocaleFormat } from "./types";

export { NBSP } from "./types";
export type { LocaleFormat };

/** How every site locale writes dates, numbers and prices; each language is one module of this folder. */
export const localeFormats: Record<SiteLocale, LocaleFormat> = {
  "nb-NO": nb,
  "nn-NO": nn,
  "en-GB": en,
  "sv-SE": sv,
  "da-DK": da,
  "de-DE": de,
  "fr-FR": fr,
  "es-ES": es,
  "pl-PL": pl,
};
