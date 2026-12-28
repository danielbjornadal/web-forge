import type { Issue, SiteDocument, SiteLocale } from "@forge/schema";

/** Where in the Studio an issue of the draft is fixed. */
export type IssueTarget =
  | { kind: "section"; pageId: string; sectionId: string; field: string | null }
  | { kind: "header" | "footer"; field: string | null }
  /** Without a page, the list of them. */
  | { kind: "page"; pageId: string | null }
  | { kind: "settings" }
  | { kind: "collections" }
  | { kind: "dataSources" }
  /** A translation, or the site's languages: fixed on the Languages screen. */
  | { kind: "languages"; locale: SiteLocale | null }
  | { kind: "other" };

const fieldOf = (rest: Issue["path"]) =>
  rest[0] === "props" && rest.length > 1 ? rest.slice(1).join(".") : null;

export function locateIssue(issue: Issue, document: SiteDocument | undefined): IssueTarget {
  const [area, index, kind, sectionIndex, ...rest] = issue.path;
  if (issue.locale) return { kind: "languages", locale: issue.locale };
  if (area === "site" && index === "languages") return { kind: "languages", locale: null };
  if (area === "pages" && index === undefined) return { kind: "page", pageId: null };
  if (area === "pages" && typeof index === "number") {
    const page = document?.pages[index];
    if (!page) return { kind: "other" };
    if (kind === "sections" && typeof sectionIndex === "number") {
      const section = page.sections[sectionIndex];
      if (section)
        return { kind: "section", pageId: page.id, sectionId: section.id, field: fieldOf(rest) };
    }
    return { kind: "page", pageId: page.id };
  }
  if (area === "site" && (index === "header" || index === "footer"))
    return { kind: index, field: fieldOf(issue.path.slice(2)) };
  if (area === "site") return { kind: "settings" };
  if (area === "items" || area === "collections") return { kind: "collections" };
  if (area === "dataSources") return { kind: "dataSources" };
  return { kind: "other" };
}
