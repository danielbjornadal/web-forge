import type { SiteDocument } from "@forge/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDb } from "./client";
import { apiKeys, sites, snapshots, workspaces } from "./schema";
import { testDatabaseUrl, truncateAll } from "./testing";
import { newPreviewToken } from "./tokens";

const { db, close } = createDb(testDatabaseUrl(), { max: 2 });

let ownSite: string;
let otherSite: string;
let otherWorkspace: string;
let otherSnapshot: string;

beforeAll(async () => {
  await truncateAll(db);
  const workspaceRows = await db
    .insert(workspaces)
    .values(["own", "other"].map((slug) => ({ slug, name: slug })))
    .returning({ id: workspaces.id, slug: workspaces.slug });
  const workspaceId = (slug: string) => {
    const row = workspaceRows.find((w) => w.slug === slug);
    if (!row) throw new Error(`No workspace ${slug}`);
    return row.id;
  };
  otherWorkspace = workspaceId("other");
  const siteRows = await db
    .insert(sites)
    .values(
      ["own", "other"].map((slug) => ({
        workspaceId: workspaceId(slug),
        slug,
        name: slug,
        settings: {} as SiteDocument["site"],
        previewToken: newPreviewToken(),
      })),
    )
    .returning({ id: sites.id, slug: sites.slug });
  const siteId = (slug: string) => {
    const row = siteRows.find((s) => s.slug === slug);
    if (!row) throw new Error(`No site ${slug}`);
    return row.id;
  };
  ownSite = siteId("own");
  otherSite = siteId("other");
  const [snapshot] = await db
    .insert(snapshots)
    .values({
      siteId: otherSite,
      number: 1,
      document: {} as SiteDocument,
      createdBy: "test",
    })
    .returning({ id: snapshots.id });
  if (!snapshot) throw new Error("No snapshot");
  otherSnapshot = snapshot.id;
});
afterAll(() => close());

it.each([
  {
    refused: "publishing another site's snapshot",
    constraint: "sites_published_snapshot_fk",
    write: () =>
      db.update(sites).set({ publishedSnapshotId: otherSnapshot }).where(eq(sites.id, ownSite)),
  },
  {
    refused: "a site-scoped API key for another workspace's site",
    constraint: "api_keys_site_fk",
    write: () =>
      db.insert(apiKeys).values({
        workspaceId: otherWorkspace,
        siteId: ownSite,
        name: "cross",
        prefix: "cross",
        hash: "cross",
      }),
  },
])("refuses $refused", async ({ constraint, write }) => {
  await expect(write()).rejects.toMatchObject({ cause: { constraint_name: constraint } });
});
