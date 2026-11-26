import { randomUUID } from "node:crypto";
import { type SiteDocument, validateSiteDocument } from "@forge/schema";
import { eq, sql } from "drizzle-orm";
import type { Database } from "../client";
import { pages, sites, workspaces } from "../schema";
import { newPreviewToken } from "../tokens";
import { demoPages, demoSettings } from "./demo-content";

export class InvalidSeedError extends Error {
  constructor(readonly issues: unknown[]) {
    super(`The demo site document is invalid:\n${JSON.stringify(issues, null, 2)}`);
    this.name = "InvalidSeedError";
  }
}

/**
 * Creates or refreshes the workspace `demo` and its site `demo`. Running it again
 * creates nothing new: it keeps the site's id and preview token and restores the
 * demo pages and settings to the seed content.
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
      .select({ id: sites.id, previewToken: sites.previewToken })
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
    const content = demoPages(ids);

    const candidate: SiteDocument = {
      site: demoSettings(ids),
      pages: [
        { id: ids.home, ...content.home },
        { id: ids.about, ...content.about },
      ],
      collections: [],
      items: [],
      media: [],
      customSections: [],
    };
    const result = validateSiteDocument(candidate);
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

    return { siteId, previewToken };
  });
}
