import type { Issue, IssuePath, SiteDocument } from "@forge/schema";

/** A path inside props or data as text: `items[0].title`. */
function fieldPath(path: IssuePath): string {
  return path.reduce<string>(
    (out, key) => (typeof key === "number" ? `${out}[${key}]` : out ? `${out}.${key}` : key),
    "",
  );
}

function withoutLead(path: IssuePath, lead: string): IssuePath {
  return path[0] === lead ? path.slice(1) : path;
}

function joinLocation(...parts: string[]): string {
  return parts.filter((part) => part !== "").join(" › ");
}

type LocatedIssue = {
  code: Issue["code"];
  reason?: string;
  /** The further language whose translation has the issue; fix it with updateTranslations. */
  locale?: Issue["locale"];
  message: string;
  /** Where the issue is, for people: `Page /om-oss › section 2 (services) › items[0].title`. */
  location: string;
  section?: { index: number; id: string; type: string };
  field?: string;
  path: IssuePath;
};

type IssueGroup =
  | { scope: "page"; pageId: string; path: string; title: string; issues: LocatedIssue[] }
  | { scope: "site"; issues: LocatedIssue[] }
  | { scope: "collection"; collectionId: string; slug: string; issues: LocatedIssue[] }
  | { scope: "document"; issues: LocatedIssue[] };

/**
 * The draft's issues grouped by page (and section within it), site settings, collection
 * and the rest, with readable locations. `document` is the assembled draft the issues
 * were found in, so indices map to pages, sections and items.
 */
export function groupIssues(document: SiteDocument, issues: Issue[]): IssueGroup[] {
  const pages = new Map<number, Extract<IssueGroup, { scope: "page" }>>();
  const collections = new Map<string, Extract<IssueGroup, { scope: "collection" }>>();
  const site: Extract<IssueGroup, { scope: "site" }> = { scope: "site", issues: [] };
  const rest: Extract<IssueGroup, { scope: "document" }> = { scope: "document", issues: [] };

  for (const issue of issues) {
    const [area, index, ...tail] = issue.path;
    const base = {
      code: issue.code,
      ...(issue.reason !== undefined && { reason: issue.reason }),
      ...(issue.locale !== undefined && { locale: issue.locale }),
      message: issue.message,
      path: issue.path,
    };
    const page = area === "pages" && typeof index === "number" ? document.pages[index] : undefined;
    const item = area === "items" && typeof index === "number" ? document.items[index] : undefined;

    if (page && typeof index === "number") {
      let group = pages.get(index);
      if (!group) {
        group = { scope: "page", pageId: page.id, path: page.path, title: page.title, issues: [] };
        pages.set(index, group);
      }
      const [kind, sectionIndex, ...inSection] = tail;
      const section =
        kind === "sections" && typeof sectionIndex === "number"
          ? page.sections[sectionIndex]
          : undefined;
      if (section && typeof sectionIndex === "number") {
        const field = fieldPath(withoutLead(inSection, "props"));
        group.issues.push({
          ...base,
          location: joinLocation(
            `Page ${page.path}`,
            `section ${sectionIndex + 1} (${section.type})`,
            field,
          ),
          section: { index: sectionIndex, id: section.id, type: section.type },
          ...(field && { field }),
        });
      } else {
        group.issues.push({
          ...base,
          location: joinLocation(`Page ${page.path}`, fieldPath(tail)),
        });
      }
    } else if (area === "site") {
      const inSite = issue.path.slice(1);
      const [part, ...inPart] = inSite;
      const location =
        part === "header" || part === "footer"
          ? joinLocation(`Site ${part}`, fieldPath(withoutLead(inPart, "props")))
          : joinLocation("Site settings", fieldPath(inSite));
      site.issues.push({ ...base, location });
    } else if (item) {
      const collection = document.collections.find((c) => c.id === item.collectionId);
      let group = collections.get(item.collectionId);
      if (!group) {
        group = {
          scope: "collection",
          collectionId: item.collectionId,
          slug: collection?.slug ?? "",
          issues: [],
        };
        collections.set(item.collectionId, group);
      }
      group.issues.push({
        ...base,
        location: joinLocation(
          `Collection ${collection?.slug ?? item.collectionId}`,
          `item ${item.id}`,
          fieldPath(withoutLead(tail, "data")),
        ),
      });
    } else if (area === "dataSources" && typeof index === "number") {
      const source = document.dataSources?.[index];
      rest.issues.push({ ...base, location: `Data source ${source?.slug ?? index}` });
    } else {
      rest.issues.push({ ...base, location: fieldPath(issue.path) || "Document" });
    }
  }

  return [
    ...(site.issues.length > 0 ? [site] : []),
    ...[...pages.entries()].toSorted(([a], [b]) => a - b).map(([, group]) => group),
    ...collections.values(),
    ...(rest.issues.length > 0 ? [rest] : []),
  ];
}
