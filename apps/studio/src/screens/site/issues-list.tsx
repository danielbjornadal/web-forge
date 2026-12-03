import type { Issue, SiteDocument } from "@forge/schema";
import { useNavigate } from "react-router";
import { type IssueTarget, locateIssue } from "../../editor/issues";
import { issueText } from "../../editor/validation";
import { useI18n } from "../../i18n";
import { Button } from "../../ui/button";
import { sectionTypeInfo } from "./data";
import { languageName } from "./languages-data";

/** The Studio address where an issue is fixed. */
export function issueHref(siteId: string, target: IssueTarget): string | null {
  const base = `/sites/${encodeURIComponent(siteId)}`;
  switch (target.kind) {
    case "section": {
      const params = new URLSearchParams({ section: target.sectionId });
      if (target.field) params.set("field", target.field);
      return `${base}/edit/${encodeURIComponent(target.pageId)}?${params}`;
    }
    case "header":
    case "footer": {
      const params = new URLSearchParams({ section: target.kind });
      if (target.field) params.set("field", target.field);
      return `${base}/edit?${params}`;
    }
    case "page":
      return `${base}/pages`;
    case "settings":
      return `${base}/settings`;
    case "collections":
      return `${base}/collections`;
    case "dataSources":
      return `${base}/data-sources`;
    case "languages":
      return target.locale
        ? `${base}/languages?${new URLSearchParams({ locale: target.locale })}`
        : `${base}/languages`;
    default:
      return null;
  }
}

export function IssuesList({
  siteId,
  issues,
  document,
  onNavigate,
}: {
  siteId: string;
  issues: readonly Issue[];
  document: SiteDocument | undefined;
  onNavigate?: () => void;
}) {
  const { t, schemaText, locale } = useI18n();
  const navigate = useNavigate();
  const where = (target: IssueTarget): string => {
    switch (target.kind) {
      case "section": {
        const page = document?.pages.find((p) => p.id === target.pageId);
        const section = page?.sections.find((s) => s.id === target.sectionId);
        const info = section ? sectionTypeInfo(section.type, document) : null;
        return [page?.title, info ? schemaText(info.label) : section?.type]
          .filter(Boolean)
          .join(" › ");
      }
      case "header":
        return t.editor.header;
      case "footer":
        return t.editor.footer;
      case "page":
        return document?.pages.find((p) => p.id === target.pageId)?.title ?? t.nav.pages;
      case "settings":
        return t.nav.settings;
      case "collections":
        return t.nav.collections;
      case "dataSources":
        return t.nav.dataSources;
      case "languages":
        return target.locale
          ? `${t.nav.languages} › ${languageName(target.locale, locale)}`
          : t.nav.languages;
      default:
        return t.issues.elsewhere;
    }
  };
  return (
    <ul className="divide-y divide-line">
      {issues.map((issue, index) => {
        const target = locateIssue(issue, document);
        const href = issueHref(siteId, target);
        return (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: issues have no id and keep their order
            key={index}
            className="flex items-start justify-between gap-3 py-2.5"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium">{where(target)}</p>
              <p className="text-sm text-ink-soft">{issueText(issue, t.errors)}</p>
            </div>
            {href && (
              <Button
                size="sm"
                onClick={() => {
                  onNavigate?.();
                  navigate(href);
                }}
              >
                {t.issues.fix}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
