import { useRenderContext } from "@forge/kit";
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
import type { Messages } from "./types";

export type { Messages };

/** The interface text of every site locale; each language is one module of this folder. */
export const messages: Record<SiteLocale, Messages> = {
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

/** The interface text in the site's locale. */
export function useMessages(): Messages {
  return messages[useRenderContext().locale];
}
