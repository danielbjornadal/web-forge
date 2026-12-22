import type { Database } from "@forge/db";
import type { RendererSite } from "@forge/db/renderer";
import { expect, it } from "vitest";
import { createDbHostResolver, type HostQueries } from "./db";

const site = (
  id: string,
  status: RendererSite["status"] = "claimed",
  live = status === "claimed",
): RendererSite => ({
  id,
  slug: id,
  status,
  previewToken: "k7m2xq4d",
  publishedSnapshotId: null,
  liveAt: live ? new Date("2026-12-01T10:00:00Z") : null,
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

const bySlug = new Map(
  [
    site("nilsen-elektro", "draft"),
    site("husfred", "claimed"),
    site("nisse", "draft", true),
    site("stengt", "archived", true),
  ].map((s) => [s.slug, s]),
);

it.each<[string, string, string | null]>([
  ["an unclaimed site with its token", "nilsen-elektro-k7m2xq4d", "nilsen-elektro:preview-token"],
  ["an unclaimed site with another token", "nilsen-elektro-aaaaaaaa", null],
  ["an unclaimed site by its slug alone", "nilsen-elektro", null],
  ["a claimed site with its token", "husfred-k7m2xq4d", "husfred:preview-token"],
  ["a claimed site by its slug", "husfred", "husfred:slug"],
  ["a live site nobody has claimed by its slug", "nisse", "nisse:slug"],
  ["an archived site by its slug", "stengt", null],
  ["an unknown slug", "ukjent-k7m2xq4d", null],
])("%s (%s) resolves to %s", async (_name, label, expected) => {
  const queries: HostQueries = {
    findSiteByHostname: async () => null,
    findSiteById: async (_db, id) => bySlug.get(id) ?? null,
    findSiteBySlug: async (_db, slug) => bySlug.get(slug) ?? null,
    findPrimaryHostname: async () => null,
  };
  const hosts = createDbHostResolver(
    {} as Database,
    { sitesDomain: "sites.test", slugHosts: false },
    queries,
  );

  const resolved = await hosts.resolve(`${label}.sites.test`);
  expect(resolved ? `${resolved.site.id}:${resolved.via}` : null).toBe(expected);
});
