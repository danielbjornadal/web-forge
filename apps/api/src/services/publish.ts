import { and, desc, eq, max, type Snapshot, sites, snapshots } from "@forge/db";
import { planIssues, type SiteDocument } from "@forge/schema";
import { authorizeSite } from "../auth/authorize";
import { actorLabel, type Principal } from "../auth/principal";
import { AppError } from "../errors";
import { recordAudit } from "./audit";
import { isUuid } from "./db";
import type { ServiceDeps } from "./deps";
import { readDraft } from "./draft";
import { entitlementsOf } from "./entitlements";
import { refreshSiteThumbnail, type ThumbnailDeps } from "./thumbnails";

/**
 * The most JSON a published snapshot holds. The renderer keeps published documents in a
 * cache of 64 MB by default, and loads one that does not fit from the database on every request.
 */
export const MAX_SNAPSHOT_LENGTH = 48 * 1024 * 1024;

export type SnapshotSummary = {
  id: string;
  number: number;
  createdBy: string;
  createdAt: string;
  isPublished: boolean;
};

function snapshotSummary(
  row: Pick<Snapshot, "id" | "number" | "createdBy" | "createdAt">,
  publishedId: string | null,
): SnapshotSummary {
  return {
    id: row.id,
    number: row.number,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    isPublished: row.id === publishedId,
  };
}

/**
 * Publishes the draft: reads and validates it, reads its data sources and renders its custom
 * sections without a lock, then stores it as the site's next snapshot, which the renderer then
 * serves, with the bundles of the custom sections that read data sources. An
 * invalid draft, or one with a custom section that cannot be rendered, is refused with
 * `invalid_document` and its issues. When the draft changes while it renders, it is read
 * and rendered once more; when it changes again, the publish is refused with
 * `draft_changed`. Publishes of one site store their snapshots one at a time, as each
 * holds the site row's lock from its revision check until it commits. The site's thumbnail
 * is captured afterwards, without waiting for it.
 */
export async function publishSite(
  deps: Pick<ServiceDeps, "db" | "clock" | "customSections" | "data" | "limits" | "plans"> &
    ThumbnailDeps,
  principal: Principal,
  siteId: string,
): Promise<SnapshotSummary> {
  await authorizeSite(deps.db, principal, siteId, "publish");
  deps.limits?.take(principal, "publish");
  for (let attempt = 0; attempt < 2; attempt++) {
    const draft = await readDraft(deps, siteId, "published");
    if (!draft.valid)
      throw new AppError("invalid_document", "The draft has issues to fix before publishing", {
        issues: draft.issues,
      });
    const length = JSON.stringify(draft.document).length;
    if (length > MAX_SNAPSHOT_LENGTH)
      throw new AppError("invalid_document", "The site is too large to publish", {
        issues: [
          {
            path: [],
            code: "document_too_large",
            message: `The published site would hold ${length} characters of JSON; at most ${MAX_SNAPSHOT_LENGTH} are allowed`,
          },
        ],
      });
    const snapshot = await storeSnapshot(deps, principal, siteId, draft);
    if (snapshot) {
      void refreshSiteThumbnail(deps, siteId);
      return snapshot;
    }
  }
  throw new AppError(
    "draft_changed",
    "The draft changed while it was being published; publish again",
  );
}

/** Stores a rendered draft as the next snapshot; null when the draft has changed since it was read. */
async function storeSnapshot(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  draft: { document: SiteDocument; draftRevision: number; dataBundles: Record<string, string> },
): Promise<SnapshotSummary | null> {
  return deps.db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!site) throw new AppError("not_found", "Site not found");
    if (site.draftRevision !== draft.draftRevision) return null;
    const [last] = await tx
      .select({ number: max(snapshots.number) })
      .from(snapshots)
      .where(eq(snapshots.siteId, siteId));
    const number = (last?.number ?? 0) + 1;
    const [row] = await tx
      .insert(snapshots)
      .values({
        siteId,
        number,
        document: draft.document,
        bundles: Object.keys(draft.dataBundles).length > 0 ? draft.dataBundles : null,
        createdBy: actorLabel(principal),
      })
      .returning();
    if (!row) throw new Error("Insert returned no row");
    await tx.update(sites).set({ publishedSnapshotId: row.id }).where(eq(sites.id, siteId));
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId,
      action: "site.publish",
      details: {
        snapshotId: row.id,
        number,
        draftRevision: site.draftRevision,
        previousSnapshotId: site.publishedSnapshotId,
      },
    });
    return snapshotSummary(row, row.id);
  });
}

/** The site's snapshots, newest first. */
export async function listSnapshots(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
): Promise<SnapshotSummary[]> {
  const site = await authorizeSite(deps.db, principal, siteId, "read");
  const rows = await deps.db
    .select({
      id: snapshots.id,
      number: snapshots.number,
      createdBy: snapshots.createdBy,
      createdAt: snapshots.createdAt,
    })
    .from(snapshots)
    .where(eq(snapshots.siteId, siteId))
    .orderBy(desc(snapshots.number));
  return rows.map((row) => snapshotSummary(row, site.publishedSnapshotId));
}

export async function getSnapshot(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  snapshotId: string,
): Promise<{ snapshot: SnapshotSummary; document: SiteDocument }> {
  const site = await authorizeSite(deps.db, principal, siteId, "read");
  if (!isUuid(snapshotId)) throw new AppError("not_found", "Snapshot not found");
  const [row] = await deps.db
    .select()
    .from(snapshots)
    .where(and(eq(snapshots.siteId, siteId), eq(snapshots.id, snapshotId)));
  if (!row) throw new AppError("not_found", "Snapshot not found");
  return { snapshot: snapshotSummary(row, site.publishedSnapshotId), document: row.document };
}

/**
 * Serves an earlier snapshot of the same site again. The draft stays as it is. A snapshot that
 * holds what the site's plan does not is refused with `invalid_document`, as a publish of it is.
 */
export async function rollbackSite(
  deps: Pick<ServiceDeps, "db" | "plans">,
  principal: Principal,
  siteId: string,
  snapshotId: string,
): Promise<SnapshotSummary> {
  await authorizeSite(deps.db, principal, siteId, "publish");
  if (!isUuid(snapshotId)) throw new AppError("not_found", "Snapshot not found");
  return deps.db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!site) throw new AppError("not_found", "Site not found");
    const [row] = await tx
      .select({
        id: snapshots.id,
        number: snapshots.number,
        createdBy: snapshots.createdBy,
        createdAt: snapshots.createdAt,
        document: snapshots.document,
      })
      .from(snapshots)
      .where(and(eq(snapshots.siteId, siteId), eq(snapshots.id, snapshotId)));
    if (!row) throw new AppError("not_found", "Snapshot not found");
    const allowed = entitlementsOf(deps.plans, site);
    const issues = allowed ? planIssues(row.document, allowed) : [];
    if (issues.length > 0)
      throw new AppError("invalid_document", "The version holds what the site's plan does not", {
        issues,
      });
    await tx.update(sites).set({ publishedSnapshotId: row.id }).where(eq(sites.id, siteId));
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId,
      action: "site.rollback",
      details: {
        snapshotId: row.id,
        number: row.number,
        previousSnapshotId: site.publishedSnapshotId,
      },
    });
    return snapshotSummary(row, row.id);
  });
}
