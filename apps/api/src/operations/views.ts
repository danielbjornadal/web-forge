import type { MediaView } from "../services/media/service";
import type { PageSummary, PageView } from "../services/pages";
import type { SiteView } from "../services/sites";

/** Compact shapes of what the services return, holding what an agent needs to continue. */

export function siteSummary(site: SiteView) {
  return {
    id: site.id,
    slug: site.slug,
    name: site.name,
    status: site.status,
    liveAt: site.liveAt,
    templateId: site.templateId,
    locale: site.settings.locale,
    draftRevision: site.draftRevision,
    publishedSnapshotId: site.publishedSnapshotId,
    createdAt: site.createdAt,
    updatedAt: site.updatedAt,
  };
}

/** A section without its props. */
function sectionOutline(section: { id: string; type: string; variant?: string | undefined }) {
  return {
    id: section.id,
    type: section.type,
    ...(section.variant !== undefined && { variant: section.variant }),
  };
}

export function pageOutline(page: PageSummary | PageView) {
  return {
    id: page.id,
    path: page.path,
    title: page.title,
    ...(page.description !== undefined && { description: page.description }),
    ...(page.noindex !== undefined && { noindex: page.noindex }),
    position: page.position,
    revision: page.revision,
    sections: page.sections.map(sectionOutline),
  };
}

export function mediaSummary(media: MediaView) {
  return {
    id: media.id,
    kind: media.kind,
    mime: media.mime,
    width: media.width,
    height: media.height,
    alt: media.alt,
    filename: media.filename,
    byteSize: media.byteSize,
    sourceUrl: media.sourceUrl,
    variants: media.variants.length,
    createdAt: media.createdAt,
  };
}
