import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { compile } from "tailwindcss";
import type { Diagnostic } from "../contract.ts";

const require = createRequire(import.meta.url);
const tailwindDir = dirname(require.resolve("tailwindcss/package.json"));

/** Tailwind's own stylesheets, read once. */
const tailwindFiles: Record<string, string> = Object.fromEntries(
  ["theme.css", "utilities.css"].map((name) => [
    `tailwindcss/${name}`,
    readFileSync(join(tailwindDir, name), "utf8"),
  ]),
);

function removeBlock(css: string, opening: string): string {
  const start = css.indexOf(opening);
  if (start === -1) return css;
  let depth = 0;
  for (let i = start + opening.length - 1; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(0, start) + css.slice(i + 1);
  }
  throw new Error(`Unbalanced block ${opening}`);
}

/**
 * The kit's site stylesheet reduced to utilities: the same theme mapping, with
 * Tailwind's theme and the kit's theme blocks in reference mode, so they emit
 * no variables; no preflight and no base layer. Tailwind's default scale is
 * inlined, since a page defines only the variables its own stylesheet uses.
 * Colours, fonts and the radius stay `var(--…)` references to the site's theme.
 */
export function sectionStylesheet(siteStylesheet: string): string {
  const css = removeBlock(siteStylesheet, "@layer base {")
    .replace(
      '@import "tailwindcss";',
      '@import "tailwindcss/theme.css" theme(reference inline);\n@import "tailwindcss/utilities.css" layer(utilities);',
    )
    .replaceAll("@theme {", "@theme reference {")
    .replaceAll("@theme inline {", "@theme inline reference {");
  if (
    css.includes('@import "tailwindcss";') ||
    css.includes("@layer base") ||
    /@theme(?: inline)? \{/.test(css)
  )
    throw new Error("The kit's stylesheet has a shape the section stylesheet does not handle");
  return css;
}

/** Candidate class names: every run of characters between whitespace, quotes and backticks. */
export function extractCandidates(source: string): string[] {
  const tokens = source.split(/[\s"'`]+/).filter((t) => t.length > 0 && t.length < 200);
  return [...new Set(tokens)];
}

/** Resolves CSS escapes (`\75`, `\:`) so refused text cannot hide behind them. */
function unescapeCss(css: string): string {
  return css
    .replace(/\\\r?\n/g, "")
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, hex: string) =>
      String.fromCodePoint(Math.min(Number.parseInt(hex, 16), 0x10ffff) || 0xfffd),
    )
    .replace(/\\(.)/g, "$1");
}

/** Text the section's CSS may not contain, after escapes are resolved. */
const refused: Array<[RegExp, string]> = [
  [/url\s*\(/, "url("],
  [/(?<![\w-])src\s*\(/, "src("],
  [/image-set\s*\(/, "image-set("],
  [/(?<![\w-])image\s*\(/, "image("],
  [/@import/, "@import"],
  [/expression\s*\(/, "expression("],
  [/javascript\s*:/, "javascript:"],
  [/-moz-binding|behavior\s*:/, "a binding"],
  [/<\/|<!/, "</ or <!"],
];

/** The refused texts the CSS contains. */
export function refusedCss(css: string): string[] {
  const text = unescapeCss(css).toLowerCase();
  return refused.filter(([pattern]) => pattern.test(text)).map(([, label]) => label);
}

export type CssResult = { ok: true; css: string } | { ok: false; diagnostics: Diagnostic[] };

/**
 * Builds the CSS of the utilities a section's source uses. A fresh compiler per
 * section: Tailwind's compiler accumulates every candidate it has built.
 */
export async function buildSectionCss(stylesheet: string, source: string): Promise<CssResult> {
  const compiler = await compile(stylesheet, {
    base: tailwindDir,
    loadStylesheet: async (id) => {
      const content = tailwindFiles[id];
      if (content === undefined) throw new Error(`Unknown stylesheet ${id}`);
      return { path: join(tailwindDir, id), base: tailwindDir, content };
    },
  });
  const candidates = extractCandidates(source);
  const css = compiler
    .build(candidates)
    .replace(/\/\*![\s\S]*?\*\/\s*/g, "")
    .trim();
  const found = refusedCss(css);
  if (found.length === 0) return { ok: true, css };
  const help =
    "arbitrary values may not load resources or escape the stylesheet; use the kit's Image for pictures";
  const culprits = candidates.filter((candidate) => refusedCss(candidate).length > 0);
  if (culprits.length === 0)
    return {
      ok: false,
      diagnostics: found.map((label) => ({
        stage: "css",
        message: `The generated CSS contains ${label}: ${help}`,
      })),
    };
  return {
    ok: false,
    diagnostics: culprits.map((candidate) => ({
      stage: "css",
      message: `The class \`${candidate}\` generates CSS with ${refusedCss(candidate).join(", ")}: ${help}`,
      ...position(source, source.indexOf(candidate)),
    })),
  };
}

function position(source: string, index: number): { line: number; column: number } {
  const before = source.slice(0, Math.max(index, 0)).split("\n");
  return { line: before.length, column: (before.at(-1)?.length ?? 0) + 1 };
}
