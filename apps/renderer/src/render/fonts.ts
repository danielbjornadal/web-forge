import { type FontFamily, fontFamilies, type ThemeTokens } from "@forge/schema";
import { escapeHtml } from "./html";

/** A WOFF2 file of a theme font family, served under `/_forge/assets/`. */
export type FontFile = {
  family: FontFamily;
  path: string;
  subset: "latin" | "latin-ext";
  style: "normal" | "italic";
  /** The CSS `font-weight` the file covers: a range such as `100 900` for a variable font, else one weight. */
  weight: string;
  unicodeRange: string;
};

const systemStacks = {
  serif:
    'ui-serif, Charter, "Bitstream Charter", "Sitka Text", Cambria, Georgia, "Times New Roman", serif',
  "sans-serif":
    'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif',
} as const;

function stack(family: FontFamily): string {
  return `"${family}", ${systemStacks[fontFamilies[family]]}`;
}

/**
 * The font variables with system fonts behind the theme's families, so text keeps
 * a fitting look until the family's files have loaded. Overrides the generic
 * fallbacks of `themeToCss`.
 */
export function fontStackCss(theme: ThemeTokens): string {
  return `:root {\n  --font-heading: ${stack(theme.fonts.heading)};\n  --font-body: ${stack(theme.fonts.body)};\n}\n`;
}

const themeFamilies = (theme: ThemeTokens): FontFamily[] => [
  ...new Set([theme.fonts.heading, theme.fonts.body]),
];

/**
 * `@font-face` rules for the theme's heading and body families, pointing at the
 * font files the renderer serves itself; fonts are never loaded from a
 * third-party host. Each subset's `unicode-range` makes browsers fetch only the
 * files the page's text needs.
 */
export function fontFaceCss(theme: ThemeTokens, fonts: readonly FontFile[]): string {
  const families = themeFamilies(theme);
  return fonts
    .filter((font) => families.includes(font.family))
    .map(
      (font) =>
        `@font-face {\n  font-family: "${font.family}";\n  font-style: ${font.style};\n  font-weight: ${font.weight};\n  font-display: swap;\n  src: url("${font.path}") format("woff2");\n  unicode-range: ${font.unicodeRange};\n}\n`,
    )
    .join("");
}

/** The file of a family that renders Latin text of a weight in normal style. */
function latinFile(fonts: readonly FontFile[], family: FontFamily, weight: number) {
  return fonts.find((font) => {
    if (font.family !== family || font.subset !== "latin" || font.style !== "normal") return false;
    const [min = 0, max = min] = font.weight.split(" ").map(Number);
    return weight >= min && weight <= max;
  });
}

/**
 * Preload links for the Latin files of the theme's families: the body text's
 * regular weight and the headings' semibold, which is one file for a variable font.
 */
export function fontPreloadLinks(theme: ThemeTokens, fonts: readonly FontFile[]): string[] {
  const files = [
    latinFile(fonts, theme.fonts.heading, 600),
    latinFile(fonts, theme.fonts.body, 400),
  ].filter((font) => font !== undefined);
  return [...new Set(files.map((font) => font.path))].map(
    (path) =>
      `<link rel="preload" href="${escapeHtml(path)}" as="font" type="font/woff2" crossorigin>`,
  );
}
