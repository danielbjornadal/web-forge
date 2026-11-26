import type { Database } from "@forge/db";
import type { RendererSite } from "@forge/db/renderer";
import { expect, it } from "vitest";
import { createDbHostResolver, type HostQueries } from "./db";

const site = (id: string): RendererSite => ({
  id,
  slug: id,
  status: "claimed",
  previewToken: `${id}-token`,
  publishedSnapshotId: null,
});

it.each<[string, string | null]>([
  ["moved to another site", "site-b"],
  ["removed", null],
])("a domain %s right after a request resolves to %s", async (_name, after) => {
  const active = new Map<string, string>([["www.bakeri.no", "site-a"]]);
  const queries: HostQueries = {
    findSiteByHostname: async (_db, hostname) => {
      const id = active.get(hostname);
      return id ? { site: site(id), kind: "custom", isPrimary: false } : null;
    },
    findSiteById: async (_db, id) => site(id),
    findSiteByPreviewToken: async () => null,
    findSiteBySlug: async () => null,
    findPrimaryHostname: async () => null,
  };
  const hosts = createDbHostResolver(
    {} as Database,
    { sitesDomain: "sites.test", slugHosts: false },
    queries,
  );

  expect((await hosts.resolve("www.bakeri.no"))?.site.id).toBe("site-a");
  if (after) active.set("www.bakeri.no", after);
  else active.delete("www.bakeri.no");
  expect((await hosts.resolve("www.bakeri.no"))?.site.id ?? null).toBe(after);
});
