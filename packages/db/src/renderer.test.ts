import type { SiteDocument } from "@forge/schema";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDb } from "./client";
import { loadSnapshotDocument } from "./renderer";
import { sites, snapshots, workspaces } from "./schema";
import { testDatabaseUrl, truncateAll } from "./testing";
import { newPreviewToken } from "./tokens";

const { db, close } = createDb(testDatabaseUrl(), { max: 2 });

beforeAll(() => truncateAll(db));
afterAll(() => close());

it("loads a snapshot only for the site it belongs to", async () => {
  const [workspace] = await db
    .insert(workspaces)
    .values({ slug: "renderer", name: "Renderer" })
    .returning({ id: workspaces.id });
  if (!workspace) throw new Error("No workspace");
  const siteRows = await db
    .insert(sites)
    .values(
      ["owner", "other"].map((slug) => ({
        workspaceId: workspace.id,
        slug,
        name: slug,
        settings: {} as SiteDocument["site"],
        previewToken: newPreviewToken(),
      })),
    )
    .returning({ id: sites.id, slug: sites.slug });
  const owner = siteRows.find((s) => s.slug === "owner");
  const other = siteRows.find((s) => s.slug === "other");
  if (!owner || !other) throw new Error("No sites");
  const document = { pages: [] } as unknown as SiteDocument;
  const [snapshot] = await db
    .insert(snapshots)
    .values({ siteId: owner.id, number: 1, document, createdBy: "test" })
    .returning({ id: snapshots.id });
  if (!snapshot) throw new Error("No snapshot");

  expect(await loadSnapshotDocument(db, owner.id, snapshot.id)).toEqual(document);
  expect(await loadSnapshotDocument(db, other.id, snapshot.id)).toBeNull();
});
