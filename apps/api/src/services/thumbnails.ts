import { and, asc, eq, isNotNull, isNull, ne, sites, sql } from "@forge/db";
import sharp from "sharp";
import { authorizeSite } from "../auth/authorize";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import { captureScreenshot } from "../mcp/screenshot";
import type { ServiceDeps } from "./deps";
import type { StoredObject } from "./media/storage";
import { signPreviewToken } from "./preview";

/** The thumbnail's size: the first screen of the desktop viewport (1440 × 900), scaled down. */
const WIDTH = 640;
const HEIGHT = 400;

/** How long the preview link the screenshot service loads works. */
const CAPTURE_PREVIEW_TTL_SECONDS = 300;

export type ThumbnailDeps = Pick<
  ServiceDeps,
  "db" | "storage" | "logger" | "clock" | "preview" | "screenshot"
>;

/** `sites/<siteId>/thumbnail.webp`, among the site's files, so deleting the site removes it. */
export function thumbnailKey(siteId: string): string {
  return `sites/${siteId}/thumbnail.webp`;
}

/** The capture of each site in progress in this process, so the next one waits for it. */
const inProgress = new Map<string, Promise<boolean>>();

/**
 * Captures the first screen of the site's home page in its draft, as visitors see it on a
 * desktop, stores it as a 640 × 400 WebP and sets `thumbnail_at`. Answers whether it did:
 * without the screenshot service it does nothing, and a failure is logged and keeps the
 * previous thumbnail. Captures of one site run one after another, so the last one stays.
 */
export function refreshSiteThumbnail(deps: ThumbnailDeps, siteId: string): Promise<boolean> {
  if (!deps.screenshot) return Promise.resolve(false);
  const capture = (inProgress.get(siteId) ?? Promise.resolve(false)).then(() =>
    captureThumbnail(deps, siteId),
  );
  inProgress.set(siteId, capture);
  void capture.finally(() => {
    if (inProgress.get(siteId) === capture) inProgress.delete(siteId);
  });
  return capture;
}

async function captureThumbnail(deps: ThumbnailDeps, siteId: string): Promise<boolean> {
  const settings = deps.screenshot;
  if (!settings) return false;
  try {
    const expiresAt = new Date(deps.clock.now().getTime() + CAPTURE_PREVIEW_TTL_SECONDS * 1000);
    const token = signPreviewToken(deps.preview.signingSecret, siteId, expiresAt);
    const shot = await captureScreenshot(settings, {
      url: `${settings.previewBaseUrl}/_preview/${token}/`,
      viewport: "desktop",
      fullPage: false,
    });
    const image = await sharp(shot.data)
      .resize(WIDTH, HEIGHT, { fit: "cover", position: "top" })
      .webp({ quality: 75 })
      .toBuffer();
    await deps.storage.put(thumbnailKey(siteId), image, {
      contentType: "image/webp",
      contentLength: image.byteLength,
    });
    const updated = await deps.db
      .update(sites)
      .set({ thumbnailAt: deps.clock.now(), updatedAt: sql`${sites.updatedAt}` })
      .where(eq(sites.id, siteId))
      .returning({ id: sites.id });
    if (updated.length === 0) {
      await deps.storage.delete([thumbnailKey(siteId)]);
      return false;
    }
    return true;
  } catch (err) {
    deps.logger.warn({ err, siteId }, "Capturing the site's thumbnail failed");
    return false;
  }
}

/**
 * Captures thumbnails of the published sites that are not archived and have none, one at a
 * time, from the current draft of each home page.
 */
export async function captureMissingThumbnails(
  deps: ThumbnailDeps,
): Promise<{ captured: number; failed: number }> {
  const rows = await deps.db
    .select({ id: sites.id })
    .from(sites)
    .where(
      and(
        isNotNull(sites.publishedSnapshotId),
        ne(sites.status, "archived"),
        isNull(sites.thumbnailAt),
      ),
    )
    .orderBy(asc(sites.createdAt));
  let captured = 0;
  for (const { id } of rows) if (await refreshSiteThumbnail(deps, id)) captured++;
  return { captured, failed: rows.length - captured };
}

/**
 * The site's thumbnail, for whoever may read the site. The Studio asks for it with
 * `?v=<thumbnailAt>`, so the route lets it be cached for good.
 */
export async function openSiteThumbnail(
  deps: Pick<ServiceDeps, "db" | "storage">,
  principal: Principal,
  siteId: string,
): Promise<StoredObject> {
  const site = await authorizeSite(deps.db, principal, siteId, "read");
  const object = site.thumbnailAt ? await deps.storage.get(thumbnailKey(site.id)) : null;
  if (!object) throw new AppError("not_found", "The site has no thumbnail");
  return object;
}
