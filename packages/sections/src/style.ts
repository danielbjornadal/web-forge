import { createContext, use } from "react";

/**
 * The class names that set templates apart. Section components are shared;
 * each template's Layout provides its style to the sections inside it.
 */
export type TemplateStyle = {
  /** Alignment of section headings and short texts. */
  align: "center" | "start";
  /** Section heading (h2). */
  heading: string;
  /** Short line above a heading. */
  eyebrow: string;
  /** Introduction under a section heading. */
  intro: string;
  /** A card on the page background. */
  card: string;
  /** Photos, maps and videos inside cards and splits. */
  image: string;
  /** A coloured block: banners and highlighted sections. */
  band: string;
  /** Every second section's background, for rhythm on long pages. */
  alternate: string;
  /** The page header bar. */
  header: string;
  footer: string;
  /** Main hero heading (h1), without its colour. */
  heroHeading: string;
  /** Colour of the hero heading on the page background. */
  heroHeadingColour: string;
};

export const classicStyle: TemplateStyle = {
  align: "center",
  heading: "font-heading text-3xl sm:text-4xl font-semibold tracking-tight text-primary",
  eyebrow: "font-heading italic text-lg text-secondary",
  intro: "mt-4 text-lg text-muted",
  card: "rounded-box bg-surface p-6 shadow-sm",
  image: "rounded-box",
  band: "bg-primary text-background",
  alternate: "even:bg-surface/60",
  header: "border-b border-text/10 bg-background",
  footer: "border-t border-text/10 bg-surface text-text",
  heroHeading: "font-heading text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight",
  heroHeadingColour: "text-primary",
};

export const modernStyle: TemplateStyle = {
  align: "start",
  heading: "font-heading text-3xl sm:text-5xl font-extrabold tracking-tight text-text",
  eyebrow: "text-sm font-bold uppercase tracking-[0.2em] text-secondary",
  intro: "mt-4 max-w-2xl text-lg text-muted",
  card: "rounded-box border border-text/10 bg-background p-6",
  image: "rounded-box",
  band: "bg-secondary text-background",
  alternate: "even:bg-surface",
  header: "bg-background/95 sticky top-0 z-40 backdrop-blur border-b border-text/10",
  footer: "bg-text text-background",
  heroHeading: "font-heading text-5xl sm:text-6xl lg:text-7xl font-extrabold tracking-tight",
  heroHeadingColour: "text-text",
};

const TemplateStyleContext = createContext<TemplateStyle>(classicStyle);

export const TemplateStyleProvider = TemplateStyleContext;

/** The style of the template being rendered. */
export function useTemplateStyle(): TemplateStyle {
  return use(TemplateStyleContext);
}

export function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}
