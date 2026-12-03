import { z } from "zod";
import { colourSchema } from "./values";

/** Font families the renderer self-hosts, with the generic family used as fallback. */
export const fontFamilies = {
  Inter: "sans-serif",
  Lora: "serif",
  "Playfair Display": "serif",
  Montserrat: "sans-serif",
  "Source Sans 3": "sans-serif",
  Merriweather: "serif",
  Poppins: "sans-serif",
  "DM Sans": "sans-serif",
  "Work Sans": "sans-serif",
  Fraunces: "serif",
} as const;

export type FontFamily = keyof typeof fontFamilies;

const fontFamilySchema = z.enum(Object.keys(fontFamilies) as [FontFamily, ...FontFamily[]]);

export const colourTokenNames = [
  "primary",
  "secondary",
  "accent",
  "background",
  "surface",
  "text",
  "muted",
] as const;

export type ColourToken = (typeof colourTokenNames)[number];

const radiusValues = {
  none: "0",
  small: "0.25rem",
  medium: "0.5rem",
  large: "1rem",
  full: "9999px",
};
const spacingValues = {
  compact: { section: "3rem", gap: "1rem" },
  normal: { section: "5rem", gap: "1.5rem" },
  relaxed: { section: "7rem", gap: "2rem" },
};

export const themeTokensSchema = z.strictObject({
  colours: z.strictObject(
    Object.fromEntries(colourTokenNames.map((name) => [name, colourSchema])) as Record<
      ColourToken,
      typeof colourSchema
    >,
  ),
  fonts: z.strictObject({ heading: fontFamilySchema, body: fontFamilySchema }),
  radius: z.enum(["none", "small", "medium", "large", "full"]),
  spacing: z.enum(["compact", "normal", "relaxed"]),
});

export type ThemeTokens = z.infer<typeof themeTokensSchema>;

export const defaultThemeTokens: ThemeTokens = {
  colours: {
    primary: "#1f4e79",
    secondary: "#2e7d6b",
    accent: "#e0a526",
    background: "#ffffff",
    surface: "#f4f5f7",
    text: "#1b1f24",
    muted: "#5f6b7a",
  },
  fonts: { heading: "Lora", body: "Inter" },
  radius: "medium",
  spacing: "normal",
};

const ident = String.raw`-?[a-zA-Z_][\w-]*`;
const selectorPart = String.raw`[.#]${ident}|\[${ident}(?:="[\w -]*")?\]|::?${ident}`;
const compoundSelector = String.raw`(?:(?:${ident}|\*)(?:${selectorPart})*|(?:${selectorPart})+)`;

/**
 * A selector of compound selectors joined by descendant, child (`>`) and list (`,`)
 * combinators. A compound is a type or `*`, classes, ids, pseudo-classes and attribute
 * selectors with an optional double-quoted value of letters, digits, `_`, `-` and spaces.
 */
const themeSelectorSchema = z
  .string()
  .max(200)
  .regex(
    new RegExp(`^${compoundSelector}(?:(?: *[>,] *| +)${compoundSelector})*$`),
    'Expected a simple CSS selector such as :root or [data-theme="dark"]',
  );

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2 relative luminance of a hex colour (`#rgb` or `#rrggbb`), 0 to 1; null for anything else. */
function luminance(hex: string): number | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match?.[1]) return null;
  const digits = match[1].length === 3 ? [...match[1]].map((d) => d + d).join("") : match[1];
  const [r, g, b] = [0, 2, 4].map((i) => channel(Number.parseInt(digits.slice(i, i + 2), 16))) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio of two hex colours, from 1 to 21; null when one is not a hex colour. */
export function contrastRatio(a: string, b: string): number | null {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return null;
  const [light, dark] = la > lb ? [la, lb] : [lb, la];
  return (light + 0.05) / (dark + 0.05);
}

/** Whether a background is dark: white text on it contrasts more than black. */
function isDark(background: string): boolean {
  return (contrastRatio(background, "#ffffff") ?? 0) > (contrastRatio(background, "#000000") ?? 0);
}

/**
 * CSS custom properties for the tokens, in a rule for `selector`:
 * `--color-<token>`, `--font-heading`, `--font-body`, `--radius`,
 * `--space-section` (vertical padding of a section) and `--space-gap`, and
 * `color-scheme: dark` on a dark background, so native controls and scrollbars follow.
 * The tokens and the selector are validated first, so neither can break out of the rule.
 */
export function themeToCss(tokens: ThemeTokens, selector = ":root"): string {
  const t = themeTokensSchema.parse(tokens);
  themeSelectorSchema.parse(selector);
  const font = (family: FontFamily) => `"${family}", ${fontFamilies[family]}`;
  const declarations = [
    ...colourTokenNames.map((name) => `--color-${name}: ${t.colours[name]};`),
    `--font-heading: ${font(t.fonts.heading)};`,
    `--font-body: ${font(t.fonts.body)};`,
    `--radius: ${radiusValues[t.radius]};`,
    `--space-section: ${spacingValues[t.spacing].section};`,
    `--space-gap: ${spacingValues[t.spacing].gap};`,
    ...(isDark(t.colours.background) ? ["color-scheme: dark;"] : []),
  ];
  return `${selector} {\n${declarations.map((d) => `  ${d}`).join("\n")}\n}\n`;
}
