import type { SiteLocale } from "@forge/schema";
import { formatNumber } from "./format";
import { localeFormats } from "./locales";

/*
 * The arithmetic and number format of calculators, shared by the server render
 * (`CalcOutput`) and the site script, so both show the same result for the same
 * inputs. Pure and without `Intl`, so it also runs in the sandbox.
 */

/**
 * The terms of a result: a factor per input name, or per product of input names
 * joined by `*` (`"length*width": 450`). The result is `base` plus the sum of each
 * factor times its inputs.
 */
export type CalcTerms = Readonly<Record<string, number>>;

/** The inputs of a calculator by name. */
export type CalcValues = Readonly<Record<string, number>>;

/** What a calculator output shows: its terms, a base and the fraction digits of the result. */
export type CalcOutputSpec = { terms: CalcTerms; base?: number; decimals?: number };

export const MAX_CALC_TERMS = 50;
const MAX_DECIMALS = 6;
const termKey = /^[A-Za-z][\w-]{0,39}(?:\*[A-Za-z][\w-]{0,39}){0,3}$/;

/** Shown for a result that cannot be computed, such as with an empty input. */
export const CALC_EMPTY = "–";

/**
 * Valid terms from untrusted input: at most `MAX_CALC_TERMS`, keys of input names joined
 * by `*`, finite factors. Undefined for anything else.
 */
export function parseCalcTerms(value: unknown): CalcTerms | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value);
  if (entries.length > MAX_CALC_TERMS) return undefined;
  const terms: Record<string, number> = {};
  for (const [key, factor] of entries) {
    if (!termKey.test(key) || typeof factor !== "number" || !Number.isFinite(factor))
      return undefined;
    terms[key] = factor;
  }
  return terms;
}

/**
 * `base` plus each factor times the product of its inputs. Undefined when an input a term
 * names is missing or not a finite number, or the result is not finite.
 */
export function computeCalc(terms: CalcTerms, values: CalcValues, base = 0): number | undefined {
  let total = base;
  for (const [key, factor] of Object.entries(terms)) {
    let product = factor;
    for (const name of key.split("*")) {
      const value = Object.hasOwn(values, name) ? values[name] : undefined;
      if (value === undefined || !Number.isFinite(value)) return undefined;
      product *= value;
    }
    total += product;
  }
  return Number.isFinite(total) ? total : undefined;
}

function decimalsOf(spec: CalcOutputSpec): number {
  const decimals = spec.decimals ?? 0;
  return Number.isInteger(decimals) ? Math.min(Math.max(decimals, 0), MAX_DECIMALS) : 0;
}

/** The text of an output for the given inputs: the result in the locale's format, or `CALC_EMPTY`. */
export function calcOutputText(
  spec: CalcOutputSpec,
  values: CalcValues,
  locale: SiteLocale,
): string {
  const result = computeCalc(spec.terms, values, spec.base ?? 0);
  if (result === undefined) return CALC_EMPTY;
  return formatNumber(result, locale, { decimals: decimalsOf(spec) });
}

/** The attributes that carry an output's spec to the site script. */
export function calcOutputAttributes(spec: CalcOutputSpec): Record<string, string> {
  return {
    "data-calc-terms": JSON.stringify(spec.terms),
    "data-calc-base": String(spec.base ?? 0),
    "data-calc-decimals": String(decimalsOf(spec)),
  };
}

/** An output's spec from its attributes as the browser reads them; undefined when they are not valid. */
export function readCalcOutput(attributes: {
  terms?: string | undefined;
  base?: string | undefined;
  decimals?: string | undefined;
}): CalcOutputSpec | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(attributes.terms ?? "");
  } catch {
    return undefined;
  }
  const terms = parseCalcTerms(parsed);
  const base = Number(attributes.base ?? "0");
  const decimals = Number(attributes.decimals ?? "0");
  if (!terms || !Number.isFinite(base) || !Number.isInteger(decimals)) return undefined;
  return { terms, base, decimals };
}

/** A site locale from an attribute; `en-GB` for anything else. */
export function readCalcLocale(value: string | undefined): SiteLocale {
  return value !== undefined && Object.hasOwn(localeFormats, value)
    ? (value as SiteLocale)
    : "en-GB";
}
