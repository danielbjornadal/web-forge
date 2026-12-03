import { useQuery } from "@tanstack/react-query";
import { api } from "../api/endpoints";
import type { Me, SiteRole, SiteStatus } from "../api/types";

export type SiteListEntry = {
  id: string;
  name: string;
  slug: string;
  status: SiteStatus;
  /** The person's roles on the site; null for a platform admin who is not a member. */
  roles: SiteRole[] | null;
};

/**
 * The sites on the person's front page: every site for a platform admin, with their roles
 * where they are a member, and the sites they are a member of for everyone else.
 */
export function useSiteList(me: Me | undefined) {
  const isPlatformAdmin = me?.isPlatformAdmin === true;
  const all = useQuery({
    queryKey: ["sites"],
    queryFn: () => api.listSites(),
    enabled: isPlatformAdmin,
  });
  if (!me) return { sites: [] as SiteListEntry[], isPending: true, isError: false };
  if (!isPlatformAdmin) return { sites: me.sites, isPending: false, isError: false };
  const roles = new Map(me.sites.map((s) => [s.id, s.roles]));
  const sites: SiteListEntry[] = (all.data ?? []).map((s) => ({
    id: s.id,
    name: s.name,
    slug: s.slug,
    status: s.status,
    roles: roles.get(s.id) ?? null,
  }));
  return { sites, isPending: all.isPending, isError: all.isError };
}
