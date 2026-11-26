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
import { PreviewNotice } from "./parts";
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

/**
 * One section of a page with its template's component. Props are parsed against
 * the section type first, so defaults are filled in; a section that does not
 * parse, or a custom section, renders a notice in preview and nothing when published.
 */
export function SectionView({ template, section }: { template: Template; section: Section }) {
  if (!isSectionType(section.type))
    return <SectionProblem section={section} detail="custom sections render when published" />;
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
};

/** The body of a page: the template's Layout with the site's header and footer around the page's sections. */
export function SitePage({ template, document, page, banner }: SitePageProps) {
  const { header, footer } = document.site;
  const { Layout } = template;
  return (
    <Layout
      banner={banner}
      header={header && <SectionView template={template} section={header} />}
      footer={footer && <SectionView template={template} section={footer} />}
    >
      {page.sections.map((section) => (
        <SectionView key={section.id} template={template} section={section} />
      ))}
    </Layout>
  );
}
