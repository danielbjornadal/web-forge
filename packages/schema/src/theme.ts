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

/**
 * CSS custom properties for the tokens, in a rule for `selector`:
 * `--color-<token>`, `--font-heading`, `--font-body`, `--radius`,
 * `--space-section` (vertical padding of a section) and `--space-gap`.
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
  ];
  return `${selector} {\n${declarations.map((d) => `  ${d}`).join("\n")}\n}\n`;
}
