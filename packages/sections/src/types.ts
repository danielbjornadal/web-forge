import type { SectionProps, SectionType, SectionVariantId, ThemeTokens } from "@forge/schema";
import type { ComponentType, ReactNode } from "react";

/** What a section component receives: its id, its variant (the type's first when unset) and its parsed props. */
export type SectionComponentProps<K extends SectionType> = {
  id: string;
  variant: SectionVariantId<K>;
  props: SectionProps[K];
};

/** The page shell a template draws around the sections. */
export type LayoutProps = {
  /** The rendered header section, or nothing when the site has none. */
  header: ReactNode;
  footer: ReactNode;
  /** Shown above the header, such as the preview's list of problems. */
  banner?: ReactNode;
  /** The page's sections. */
  children: ReactNode;
};

/** A template renders every built-in section type, so switching template never loses content. */
export type Template = {
  id: string;
  name: string;
  description: string;
  Layout: ComponentType<LayoutProps>;
  sections: { [K in SectionType]: ComponentType<SectionComponentProps<K>> };
  defaultTheme: ThemeTokens;
};

export type TemplateSummary = Pick<Template, "id" | "name" | "description">;
