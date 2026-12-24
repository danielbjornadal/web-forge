import type { Issue, IssuePath, SiteDocument } from "@forge/schema";
import type { DomainRecord, DomainView } from "../services/domains";
import type { MediaView } from "../services/media/service";
import type { PageSummary, PageView } from "../services/pages";
import type { SiteView } from "../services/sites";

/** Compact shapes of what the services return, holding what an agent needs to continue. */

const osloFormat = new Intl.DateTimeFormat("nb-NO", {
  timeZone: "Europe/Oslo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** An ISO time as Norwegian time for summaries: `30.10.2026 14:30 (Norwegian time)`. */
export function osloTime(iso: string): string {
  const parts = Object.fromEntries(
    osloFormat.formatToParts(new Date(iso)).map((part) => [part.type, part.value]),
  );
  return `${parts.day}.${parts.month}.${parts.year} ${parts.hour}:${parts.minute} (Norwegian time)`;
}

/** Where a site is served under the sites domain: `<host label>.<host of SITES_BASE_URL>`. */
export function siteAddress(site: Pick<SiteView, "hostLabel">, sitesBaseUrl: string) {
  const base = new URL(sitesBaseUrl);
  const hostname = `${site.hostLabel}.${base.hostname}`;
  const port = base.port ? `:${base.port}` : "";
  return { hostname, siteUrl: `${base.protocol}//${hostname}${port}/` };
}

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
export function sectionOutline(section: {
  id: string;
  type: string;
  variant?: string | undefined;
}) {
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

/** What an agent does next about a domain; `steps` say how, in order. */
export type DomainNextAction =
  | "create_dns_records"
  | "add_again"
  | "make_primary"
  | "go_live"
  | "none";

const recordNotes: Record<DomainRecord["purpose"], { required: boolean; note: string }> = {
  routing: { required: true, note: "Sends visitors to the site" },
  ownership: {
    required: true,
    note: "Proves the domain is the site's; it may be removed once the domain is active",
  },
};

const statusWords: Record<DomainView["status"], string> = {
  pending: "waiting for DNS",
  active: "active",
  failed: "not working",
};

const failureWords: Record<string, string> = {
  ownership_not_verified: "The ownership record was not found within 72 hours.",
  hostname_taken:
    "Another site proved that it owns the hostname, so this site cannot use it. Check the hostname with the owner, and remove the domain here.",
  site_archived:
    "The domain was disconnected when the site was archived. Once the site is restored, remove the domain and add it again.",
};

const checkAgain =
  "Then call forge_check_domain, which looks the ownership record up at once; Web Forge also checks pending domains every minute by itself.";

const createRecords = (hostname: string) =>
  `Create every record of records where the DNS of ${hostname} is managed: with your own DNS tool for that provider (such as its MCP server), or by giving the owner the type, name and value of each. Web Forge never writes DNS itself. Write names and values exactly as shown; a provider that adds the domain to the name itself takes the name without it, such as _forge-verify for the TXT record.`;

function nextSteps(domain: DomainView): { action: DomainNextAction; steps: string[] } {
  if (domain.status === "failed") {
    const why = failureWords[domain.failureReason ?? ""] ?? "The domain does not work.";
    if (domain.kind !== "custom" || domain.failureReason !== "ownership_not_verified")
      return { action: "none", steps: [why] };
    return {
      action: "add_again",
      steps: [
        why,
        "Remove the domain with forge_remove_domain and add it again with forge_add_domain. The new domain gets a new ownership value; when another site has proven the hostname meanwhile, it cannot be added here.",
        "Create the records of the new answer within 72 hours.",
      ],
    };
  }

  if (domain.status === "pending")
    return {
      action: "create_dns_records",
      steps: [
        createRecords(domain.hostname),
        `${checkAgain} DNS changes take from a few minutes to some hours.`,
        "When the ownership record has not been found within 72 hours of adding the domain, the domain fails and has to be added again.",
      ],
    };

  const served = [`The site answers on ${domain.hostname} once its DNS leads to Web Forge.`];
  if (!domain.siteLive)
    served.push(
      "The site is private: search engines are told to stay away on this domain too, and it sends no e-mail and takes no bookings. Make it live with forge_set_site_live when the business is to use it.",
    );
  if (domain.kind === "custom")
    served.push("Keep the routing record; the ownership record may now be removed.");
  if (domain.kind === "external")
    served.push("Web Forge only stores this domain; its DNS is set up outside Web Forge.");
  if (domain.isPrimary)
    return {
      action: domain.siteLive ? "none" : "go_live",
      steps: [
        ...served,
        "It is the primary domain: the site's other addresses send visitors to it.",
      ],
    };
  return {
    action: "make_primary",
    steps: [
      ...served,
      "Make it the primary domain with forge_set_primary_domain, unless another domain of the site should be: the site's other addresses then send visitors to it.",
    ],
  };
}

/** The actions whose records are still to create. */
const recordActions = new Set<DomainNextAction>(["create_dns_records"]);

/**
 * A domain as the Studio's domain card shows it: each record's purpose and the next step.
 * A failed domain that cannot come back lists no records, since its values are not the
 * ones to create.
 */
export function domainGuide(domain: DomainView) {
  const next = nextSteps(domain);
  const stale = domain.status === "failed" && !recordActions.has(next.action);
  return {
    ...domain,
    records: stale
      ? []
      : domain.records.map((record) => ({ ...record, ...recordNotes[record.purpose] })),
    next,
  };
}

/** The domain card as text: status, last check, the records to create and what to do next. */
export function domainSummary(domain: DomainView): string {
  const { next, records } = domainGuide(domain);
  const lines = [
    `${domain.hostname} (${domain.kind}${domain.isPrimary ? ", primary" : ""}): ${statusWords[domain.status]}${domain.checkedAt ? `, checked ${osloTime(domain.checkedAt)}` : ""}.`,
  ];
  if (domain.kind === "custom" && domain.status === "pending" && !domain.ownershipVerified)
    lines.push("The ownership record was not found at the last check.");
  if (recordActions.has(next.action) && records.length > 0) {
    lines.push("Records to create:");
    for (const record of records) {
      const { required, note } = recordNotes[record.purpose];
      lines.push(
        `- ${record.type} ${record.name} = ${record.value} (${required ? "required" : "optional"}: ${note})`,
      );
    }
  }
  lines.push(`Next (${next.action}):`, ...next.steps.map((step, i) => `${i + 1}. ${step}`));
  return lines.join("\n");
}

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
  /** The further language whose translation has the issue; fix it with forge_set_translations. */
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
