import { and, eq, sites, snapshots } from "@forge/db";
import type { DataValues } from "@forge/schema";
import { AppError } from "../errors";
import { osloDate, renderCustomSections } from "./custom-render";
import { readDataValues } from "./data/values";
import { isUuid } from "./db";
import type { ServiceDeps } from "./deps";

/**
 * What changes on a published page as its data sources change: their values, the HTML of
 * the custom sections that read them, and how long the renderer may reuse this answer.
 */
export type LiveContent = {
  data: DataValues;
  rendered: Record<string, string>;
  maxAgeSeconds: number;
};

/** How long an answer for a snapshot without data sources holds: nothing in it changes. */
const STATIC_MAX_AGE_SECONDS = 3600;
const LIVE_RENDER_BUDGET_MS = 8000;

/**
 * The live content of a site's published snapshot: each data source's value, fetched when due
 * (the snapshot's own value when it cannot be), and the custom sections that read data
 * rendered with it, from the bundles stored with the snapshot, so later edits of the draft
 * never show. A section that does not render is left out and keeps its published HTML. A
 * snapshot that is not the site's published one answers `not_found`.
 */
export async function liveContent(
  deps: Pick<ServiceDeps, "db" | "clock" | "customSections" | "data" | "logger">,
  siteId: string,
  snapshotId: string,
): Promise<LiveContent> {
  const notFound = () => new AppError("not_found", "Snapshot not found");
  if (!isUuid(siteId) || !isUuid(snapshotId)) throw notFound();
  const [row] = await deps.db
    .select({
      document: snapshots.document,
      bundles: snapshots.bundles,
      workspaceId: sites.workspaceId,
    })
    .from(snapshots)
    .innerJoin(sites, eq(sites.publishedSnapshotId, snapshots.id))
    .where(and(eq(snapshots.siteId, siteId), eq(snapshots.id, snapshotId), eq(sites.id, siteId)));
  if (!row) throw notFound();
  const owner = row.workspaceId;
  const { document } = row;
  const sources = document.dataSources ?? [];
  if (sources.length === 0)
    return { data: {}, rendered: {}, maxAgeSeconds: STATIC_MAX_AGE_SECONDS };

  const published = document.data ?? {};
  for (const source of sources)
    if (Object.hasOwn(published, source.slug))
      deps.data.remember(source.url, published[source.slug] as DataValues[string], owner);
  const { data } = await readDataValues(deps.data, sources, { owner });

  let rendered: Record<string, string> = {};
  const bundles = new Map(Object.entries(row.bundles ?? {}));
  if (bundles.size > 0) {
    const result = await renderCustomSections(
      deps.customSections,
      { ...document, data: { ...published, ...data } },
      bundles,
      {
        mode: "published",
        today: osloDate(deps.clock.now()),
        budgetMs: LIVE_RENDER_BUDGET_MS,
        slugs: new Set(bundles.keys()),
      },
    );
    rendered = result.document.rendered ?? {};
    if (result.issues.length > 0)
      deps.logger.warn(
        {
          siteId,
          snapshotId,
          sections: result.issues.length,
          reasons: [...new Set(result.issues.map((issue) => issue.reason ?? issue.code))],
        },
        "Live sections kept their published HTML",
      );
  }
  return {
    data,
    rendered,
    maxAgeSeconds: Math.min(...sources.map((source) => source.refreshSeconds)),
  };
}
