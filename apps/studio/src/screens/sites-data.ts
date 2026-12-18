import { useQuery } from "@tanstack/react-query";
import { api } from "../api/endpoints";
import type { Me, SiteListItem, SiteRole, SiteStatus } from "../api/types";

export type SiteListEntry = SiteListItem & {
  /** The person's roles on the site; null for a platform admin who is not a member. */
  roles: SiteRole[] | null;
};

/**
 * The sites on the person's front page, as the API lists them for the person: every site
 * for a platform admin, the sites they are a member of for everyone else, each with their
 * roles where they are a member.
 */
export function useSiteList(me: Me | undefined) {
  const list = useQuery({ queryKey: ["sites"], queryFn: () => api.listSites(), enabled: !!me });
  if (!me) return { sites: [] as SiteListEntry[], isPending: true, isError: false };
  const roles = new Map(me.sites.map((s) => [s.id, s.roles]));
  const sites: SiteListEntry[] = (list.data ?? []).map((s) => ({
    ...s,
    roles: roles.get(s.id) ?? null,
  }));
  return { sites, isPending: list.isPending, isError: list.isError };
}

/** `all` is every site that is not archived; archived sites have a filter of their own. */
export type StatusFilter = "all" | SiteStatus;

export const statusFilters: readonly StatusFilter[] = ["all", "claimed", "draft", "archived"];

export function isStatusFilter(value: string | null): value is StatusFilter {
  return statusFilters.includes(value as StatusFilter);
}

/**
 * The sites whose name, slug, address or primary domain contain `query` (any case) and that
 * `status` takes, and how many of those matching `query` each status filter would show.
 */
export function filterSites<T extends SiteListItem>(
  sites: readonly T[],
  { query, status }: { query: string; status: StatusFilter },
): { sites: T[]; counts: Record<StatusFilter, number> } {
  const needle = query.trim().toLowerCase();
  const matching = needle
    ? sites.filter((site) =>
        [site.name, site.slug, site.hostLabel, site.primaryDomain ?? ""].some((text) =>
          text.toLowerCase().includes(needle),
        ),
      )
    : [...sites];
  const counts: Record<StatusFilter, number> = { all: 0, claimed: 0, draft: 0, archived: 0 };
  for (const site of matching) {
    counts[site.status]++;
    if (site.status !== "archived") counts.all++;
  }
  const shown = matching.filter((site) =>
    status === "all" ? site.status !== "archived" : site.status === status,
  );
  return { sites: shown, counts };
}

export type SiteMenuAction = "archive" | "restore" | "delete";

/**
 * What the site's menu offers: archive, or restore once archived, to an owner or a platform
 * admin, and deleting an archived site to a platform admin.
 */
export function siteMenuActions(
  site: Pick<SiteListEntry, "status" | "roles">,
  isPlatformAdmin: boolean,
): SiteMenuAction[] {
  const manages = isPlatformAdmin || (site.roles?.includes("owner") ?? false);
  if (!manages) return [];
  if (site.status !== "archived") return ["archive"];
  return isPlatformAdmin ? ["restore", "delete"] : ["restore"];
}
