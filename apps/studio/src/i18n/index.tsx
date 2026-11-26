import { createContext, type ReactNode, use, useCallback, useMemo, useState } from "react";
import { en } from "./en";
import { nb } from "./nb";
import { schemaNb } from "./schema-nb";

type Widen<T> = T extends string
  ? string
  : T extends (...args: infer A) => infer R
    ? (...args: A) => Widen<R>
    : { [K in keyof T]: Widen<T[K]> };

/** The shape every catalogue has: the English one with its strings widened. */
export type Messages = Widen<typeof en>;

export type Lang = "en" | "nb";

export const catalogues: Record<Lang, Messages> = { en, nb };

/** The locale of formatted dates and numbers in each language. */
export const localeOf: Record<Lang, "en-GB" | "nb-NO"> = { en: "en-GB", nb: "nb-NO" };

const STORAGE_KEY = "forge.lang";

export function initialLang(): Lang {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "en" || stored === "nb") return stored;
  } catch {}
  const browser = typeof navigator === "undefined" ? [] : navigator.languages;
  for (const tag of browser) {
    const base = tag.toLowerCase().split("-")[0];
    if (base === "nb" || base === "nn" || base === "no") return "nb";
    if (base === "en") return "en";
  }
  return "en";
}

type I18n = {
  lang: Lang;
  t: Messages;
  locale: "en-GB" | "nb-NO";
  setLang: (lang: Lang) => void;
  /** Labels, help and descriptions of built-in section types and fields, in the current language. */
  schemaText: (text: string) => string;
};

const I18nContext = createContext<I18n | null>(null);

export function I18nProvider({ children, lang: fixed }: { children: ReactNode; lang?: Lang }) {
  const [lang, setLangState] = useState<Lang>(() => fixed ?? initialLang());
  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {}
  }, []);
  const value = useMemo<I18n>(
    () => ({
      lang,
      t: catalogues[lang],
      locale: localeOf[lang],
      setLang,
      schemaText: (text) => (lang === "nb" ? (schemaNb[text] ?? text) : text),
    }),
    [lang, setLang],
  );
  return <I18nContext value={value}>{children}</I18nContext>;
}

export function useI18n(): I18n {
  const value = use(I18nContext);
  if (!value) throw new Error("useI18n needs an I18nProvider");
  return value;
}
