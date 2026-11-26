import { type FontFamily, fontFamilies, type ThemeTokens } from "@forge/schema";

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
 * a fitting look while a family is not loaded. Overrides the generic fallbacks of
 * `themeToCss`.
 */
export function fontStackCss(theme: ThemeTokens): string {
  return `:root {\n  --font-heading: ${stack(theme.fonts.heading)};\n  --font-body: ${stack(theme.fonts.body)};\n}\n`;
}

/**
 * `@font-face` rules for the theme's font families, pointing at font files the
 * renderer serves itself; fonts are never loaded from a third-party host. The
 * renderer bundles no font files, so there are no rules and the system stacks of
 * `fontStackCss` apply.
 */
export function fontFaceCss(_theme: ThemeTokens): string {
  return "";
}
