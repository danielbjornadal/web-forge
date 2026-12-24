import { useRenderContext } from "@forge/kit";
import {
  isSectionType,
  type Page,
  type Section,
  type SectionType,
  type SiteDocument,
  sectionPropsSchema,
  sectionTypes,
} from "@forge/schema";
import type { ComponentType, ReactNode } from "react";
import { useMessages } from "./messages";
import { MainHeadingContext, PreviewNotice } from "./parts";
import type { SectionComponentProps, Template } from "./types";

function SectionProblem({ section, detail }: { section: Section; detail: string }) {
  const { mode } = useRenderContext();
  const messages = useMessages();
  if (mode !== "preview") return null;
  return (
    <div data-section-id={section.id}>
      <PreviewNotice>
        <strong>{section.type}</strong> ({section.id}): {detail}. {messages.previewIssue}
      </PreviewNotice>
    </div>
  );
}

/** What stands for a custom section on the page; null when it has nothing to show. */
export type CustomSectionRenderer = (section: Section) => ReactNode | null;

/**
 * One section of a page with its template's component. Props are parsed against
 * the section type first, so defaults are filled in; a section that does not parse
 * renders a notice in preview and nothing when published. A custom section is what
 * `customSection` returns for it, or the same notice when that is null.
 */
export function SectionView({
  template,
  section,
  customSection,
}: {
  template: Template;
  section: Section;
  customSection?: CustomSectionRenderer | undefined;
}) {
  if (!isSectionType(section.type))
    return (
      customSection?.(section) ?? (
        <SectionProblem section={section} detail="the custom section did not render" />
      )
    );
  const type: SectionType = section.type;
  const parsed = sectionPropsSchema(type).safeParse(section.props);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const detail = first ? `${first.path.join(".") || "props"}: ${first.message}` : "invalid";
    return <SectionProblem section={section} detail={detail} />;
  }
  const variants: readonly { id: string }[] = sectionTypes[type].variants;
  const variant = variants.some((v) => v.id === section.variant)
    ? section.variant
    : variants[0]?.id;
  const Component = template.sections[type] as ComponentType<SectionComponentProps<SectionType>>;
  return (
    <Component
      id={section.id}
      variant={variant as SectionComponentProps<SectionType>["variant"]}
      props={parsed.data as SectionComponentProps<SectionType>["props"]}
    />
  );
}

export type SitePageProps = {
  template: Template;
  document: SiteDocument;
  page: Page;
  /** Shown above the header, such as the preview's list of problems. */
  banner?: ReactNode;
  /** The output of each custom section, such as a marker the caller replaces with its HTML. */
  customSection?: CustomSectionRenderer;
};

/**
 * Whether a built-in section shows a heading of its own: a non-empty `heading`, or opening
 * hours' default one. A reviews section shows nothing while there are none.
 */
function hasHeading(section: Section, hasReviews: boolean): boolean {
  if (!isSectionType(section.type)) return false;
  if (section.type === "reviews" && !hasReviews) return false;
  const parsed = sectionPropsSchema(section.type).safeParse(section.props);
  if (!parsed.success) return false;
  if (section.type === "openingHours") return true;
  const { heading } = parsed.data as { heading?: unknown };
  return typeof heading === "string" && heading !== "";
}

/**
 * The section whose heading is the page's `<h1>`. On a page with a hero that renders,
 * that is the hero's own heading, so none is chosen; otherwise the first section with a
 * heading. A hero whose props are invalid renders a notice instead, so it does not count.
 */
function mainHeadingSectionId(
  sections: readonly Section[],
  hasReviews: boolean,
): string | undefined {
  const headed = sections.filter((section) => hasHeading(section, hasReviews));
  return headed.some((section) => section.type === "hero") ? undefined : headed[0]?.id;
}

/** The body of a page: the template's Layout with the site's header and footer around the page's sections. */
export function SitePage({ template, document, page, banner, customSection }: SitePageProps) {
  const { header, footer } = document.site;
  const { Layout } = template;
  const { reviews } = useRenderContext();
  return (
    <Layout
      banner={banner}
      header={header && <SectionView template={template} section={header} />}
      footer={footer && <SectionView template={template} section={footer} />}
    >
      <MainHeadingContext
        value={mainHeadingSectionId(page.sections, Boolean(reviews?.items.length))}
      >
        {page.sections.map((section) => (
          <SectionView
            key={section.id}
            template={template}
            section={section}
            customSection={customSection}
          />
        ))}
      </MainHeadingContext>
    </Layout>
  );
}
