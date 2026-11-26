import type { ColourToken, ThemeTokens } from "@forge/schema";

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function rgb(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match?.[1]) return null;
  const digits = match[1].length === 3 ? [...match[1]].map((d) => d + d).join("") : match[1];
  return [0, 2, 4].map((i) => Number.parseInt(digits.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
}

function luminance(hex: string): number | null {
  const value = rgb(hex);
  if (!value) return null;
  const [r, g, b] = value.map(channel) as [number, number, number];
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

/** WCAG AA for normal text. */
export const AA_TEXT = 4.5;

/** The pairs of theme colours that sites draw as text on a background. */
export const contrastPairs: readonly {
  id: string;
  text: ColourToken;
  background: ColourToken;
}[] = [
  { id: "textOnBackground", text: "text", background: "background" },
  { id: "textOnSurface", text: "text", background: "surface" },
  { id: "mutedOnBackground", text: "muted", background: "background" },
  { id: "buttonText", text: "background", background: "primary" },
  { id: "accentButtonText", text: "text", background: "accent" },
];

export type ContrastResult = { id: string; ratio: number; passes: boolean };

/** Each pair's ratio and whether it meets WCAG AA. */
export function themeContrast(colours: ThemeTokens["colours"]): ContrastResult[] {
  return contrastPairs.map((pair) => {
    const ratio = contrastRatio(colours[pair.text], colours[pair.background]) ?? 1;
    return { id: pair.id, ratio, passes: ratio >= AA_TEXT };
  });
}
