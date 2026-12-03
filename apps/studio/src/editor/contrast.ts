import { type ColourToken, contrastRatio, type ThemeTokens } from "@forge/schema";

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
