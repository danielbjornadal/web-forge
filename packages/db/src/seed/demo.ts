import { randomUUID } from "node:crypto";
import { validateSiteDocument } from "@forge/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "../client";
import { pages, sites, snapshots, workspaces } from "../schema";
import { newPreviewToken } from "../tokens";
import { demoDocument } from "./demo-content";

export class InvalidSeedError extends Error {
  constructor(readonly issues: unknown[]) {
    super(`The demo site document is invalid:\n${JSON.stringify(issues, null, 2)}`);
    this.name = "InvalidSeedError";
  }
}

/** JSON with object keys sorted, so documents compare equal however Postgres ordered their keys. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
        )
      : item,
  );
}

/**
 * Creates or refreshes the workspace `demo` and its site `demo`, and publishes
 * the seed content. Running it again creates nothing new: it keeps the site's id
 * and preview token, restores the demo pages and settings to the seed content,
 * and adds a snapshot only when the published one differs from the seed content.
 */
export async function seedDemo(db: Database): Promise<{ siteId: string; previewToken: string }> {
  return db.transaction(async (tx) => {
    const [workspace] = await tx
      .insert(workspaces)
      .values({ slug: "demo", name: "Demo" })
      .onConflictDoUpdate({ target: workspaces.slug, set: { name: "Demo" } })
      .returning({ id: workspaces.id });
    if (!workspace) throw new Error("Workspace upsert returned no row");

    const [existing] = await tx
      .select({
        id: sites.id,
        previewToken: sites.previewToken,
        publishedSnapshotId: sites.publishedSnapshotId,
      })
      .from(sites)
      .where(eq(sites.slug, "demo"));
    const siteId = existing?.id ?? randomUUID();
    const previewToken = existing?.previewToken ?? newPreviewToken();

    const pageIds = new Map(
      existing
        ? (
            await tx
              .select({ id: pages.id, path: pages.path })
              .from(pages)
              .where(eq(pages.siteId, siteId))
          ).map((row) => [row.path, row.id])
        : [],
    );
    const ids = {
      home: pageIds.get("/") ?? randomUUID(),
      about: pageIds.get("/om-oss") ?? randomUUID(),
    };

    const result = validateSiteDocument(demoDocument(ids));
    if (!result.ok) throw new InvalidSeedError(result.issues);
    const document = result.document;

    await tx
      .insert(sites)
      .values({
        id: siteId,
        workspaceId: workspace.id,
        slug: "demo",
        name: document.site.name,
        settings: document.site,
        status: "draft",
        previewToken,
      })
      .onConflictDoUpdate({
        target: sites.id,
        set: {
          name: document.site.name,
          settings: document.site,
          draftRevision: sql`${sites.draftRevision} + 1`,
        },
      });

    for (const [position, page] of document.pages.entries()) {
      const { id, path, title, ...doc } = page;
      await tx
        .insert(pages)
        .values({ id, siteId, path, title, doc, position })
        .onConflictDoUpdate({
          target: [pages.siteId, pages.path],
          set: { title, doc, position, revision: sql`${pages.revision} + 1` },
        });
    }

    const [published] = existing?.publishedSnapshotId
      ? await tx
          .select({ document: snapshots.document })
          .from(snapshots)
          .where(and(eq(snapshots.siteId, siteId), eq(snapshots.id, existing.publishedSnapshotId)))
      : [];
    if (!published || canonicalJson(published.document) !== canonicalJson(document)) {
      const [latest] = await tx
        .select({ number: snapshots.number })
        .from(snapshots)
        .where(eq(snapshots.siteId, siteId))
        .orderBy(desc(snapshots.number))
        .limit(1);
      const [snapshot] = await tx
        .insert(snapshots)
        .values({ siteId, number: (latest?.number ?? 0) + 1, document, createdBy: "seed" })
        .returning({ id: snapshots.id });
      if (!snapshot) throw new Error("Snapshot insert returned no row");
      await tx.update(sites).set({ publishedSnapshotId: snapshot.id }).where(eq(sites.id, siteId));
    }

    return { siteId, previewToken };
  });
}
