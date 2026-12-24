import {
  dataValuesSchema,
  MAX_RENDERED_SECTION_LENGTH,
  reviewsSchema,
  reviewsShown,
  sectionIdSchema,
} from "@forge/schema";
import { z } from "zod";
import type { Logger } from "../logger";
import type { LiveContent, LiveOverlay } from "../sources";

const answerSchema = z.object({
  data: dataValuesSchema,
  rendered: z.record(sectionIdSchema, z.string().max(MAX_RENDERED_SECTION_LENGTH)),
  reviews: reviewsSchema.optional(),
  maxAgeSeconds: z.number().int().min(1).max(86_400),
});

/** How long a failed load waits before the next try, while the last overlay (or none) is served. */
const RETRY_MS = 30_000;
/** How long one load may take; it holds up a page for `waitMs` at most. */
const LOAD_TIMEOUT_MS = 30_000;
const MAX_ENTRIES = 1_000;

type Entry = { overlay: LiveOverlay | null; expires: number; pending?: Promise<void> };

/**
 * The live content of published snapshots from the content API:
 * `GET <apiUrl>/internal/sites/<siteId>/snapshots/<snapshotId>/live` with the internal token.
 * An overlay is reused for its `maxAgeSeconds` and then loaded again in the background while
 * the old one is served. The first load of a snapshot, and one that replaces old reviews, holds
 * a page up for `waitMs` at most; when it takes longer or fails, the page is served as
 * published, or with the old overlay.
 */
export function createApiLiveSource(options: {
  apiUrl: string;
  token: string;
  logger: Logger;
  waitMs: number;
  fetch?: typeof fetch;
  now?: () => number;
}): LiveContent {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const entries = new Map<string, Entry>();

  async function load(
    siteId: string,
    snapshotId: string,
  ): Promise<{ overlay: LiveOverlay; maxAgeSeconds: number } | null> {
    const url = `${options.apiUrl}/internal/sites/${encodeURIComponent(siteId)}/snapshots/${encodeURIComponent(snapshotId)}/live`;
    try {
      const response = await doFetch(url, {
        headers: { Authorization: `Bearer ${options.token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(LOAD_TIMEOUT_MS),
      });
      if (!response.ok) {
        await response.body?.cancel();
        options.logger.warn({ siteId, status: response.status }, "Live content request refused");
        return null;
      }
      const parsed = answerSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) {
        options.logger.warn(
          { siteId, issues: parsed.error.issues.slice(0, 5) },
          "Unexpected live content",
        );
        return null;
      }
      const { maxAgeSeconds, ...overlay } = parsed.data;
      return { overlay, maxAgeSeconds };
    } catch (error) {
      options.logger.warn({ siteId, err: error }, "Live content request failed");
      return null;
    }
  }

  function refresh(key: string, siteId: string, snapshotId: string, entry: Entry): void {
    const pending = load(siteId, snapshotId).then((loaded) => {
      const next: Entry = loaded
        ? { overlay: loaded.overlay, expires: now() + loaded.maxAgeSeconds * 1000 }
        : { overlay: entry.overlay, expires: now() + RETRY_MS };
      entries.delete(key);
      entries.set(key, next);
      for (const oldest of entries.keys()) {
        if (entries.size <= MAX_ENTRIES) break;
        entries.delete(oldest);
      }
    });
    entry.pending = pending;
  }

  return {
    async overlay(site, document) {
      const snapshotId = site.publishedSnapshotId;
      if (!snapshotId || (!document.dataSources?.length && reviewsShown(document) === 0))
        return null;
      const key = `${site.id}/${snapshotId}`;
      let entry = entries.get(key);
      if (!entry) {
        entry = { overlay: null, expires: 0 };
        entries.set(key, entry);
      }
      if (!entry.pending && entry.expires <= now()) refresh(key, site.id, snapshotId, entry);
      // Old reviews may hold a comment hidden since, so they are shown only when the load is slow.
      if ((entry.overlay && !entry.overlay.reviews) || !entry.pending) return entry.overlay;
      let timer: NodeJS.Timeout | undefined;
      const waited = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, options.waitMs);
      });
      await Promise.race([entry.pending, waited]);
      clearTimeout(timer);
      return entries.get(key)?.overlay ?? null;
    },
  };
}
