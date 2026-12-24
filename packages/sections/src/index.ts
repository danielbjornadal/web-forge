/**
 * The built-in section components and the templates that arrange them. A
 * template renders every built-in section type; `SitePage` renders a page of a
 * site document with a template, inside a `RenderContext` from @forge/kit.
 */
export { mapEmbedUrl, videoEmbedUrl } from "./embeds";
export { SiteLayout } from "./layout";
export { type Messages, messages } from "./messages";
export { type CustomSectionRenderer, SectionView, SitePage, type SitePageProps } from "./page";
export type { BookingTexts } from "./sections/booking";
export { classicStyle, modernStyle, type TemplateStyle, useTemplateStyle } from "./style";
export {
  builtInSections,
  classicTemplate,
  modernTemplate,
  templateById,
  templateSummaries,
  templates,
} from "./templates";
export type { LayoutProps, SectionComponentProps, Template, TemplateSummary } from "./types";
