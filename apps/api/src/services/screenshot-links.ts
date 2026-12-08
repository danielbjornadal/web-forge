import { randomBytes } from "node:crypto";
import type { Readable } from "node:stream";
import type { ServiceDeps } from "./deps";

/** How long the public address of a screenshot works. */
export const SCREENSHOT_LINK_TTL_SECONDS = 900;

const SWEEP_INTERVAL_MS = SCREENSHOT_LINK_TTL_SECONDS * 1000;

/** The folder of shared screenshots in the media bucket: `screenshots/<id>`. */
const PREFIX = "screenshots/";

/**
 * `<expiry in Unix seconds>-<32 random bytes as base64url>`. The id is all a reader needs, so
 * the random part keeps it unguessable; a changed expiry names another object, so it cannot
 * extend a link.
 */
const idPattern = /^(\d{10})-[A-Za-z0-9_-]{43}$/;

const extensions: Readonly<Record<string, string>> = { "image/webp": "webp", "image/jpeg": "jpg" };

export type ScreenshotLink = { url: string; expiresAt: string };

export type SharedScreenshot = { body: Readable; contentType: string; contentLength?: number };

/** Whether `id` is well formed and has not expired at `now`. */
function isLive(id: string, now: Date): boolean {
  const match = idPattern.exec(id);
  return match?.[1] !== undefined && Number(match[1]) * 1000 > now.getTime();
}

/**
 * Stores a screenshot under a new id for `SCREENSHOT_LINK_TTL_SECONDS` and answers its public
 * address, `<baseUrl><id>/screenshot-<viewport>.<ext>`. The last segment is only a file name
 * for whoever fetches it.
 */
export async function createScreenshotLink(
  deps: Pick<ServiceDeps, "storage" | "clock">,
  input: {
    /** The address of the screenshot route, ending in `/`. */
    baseUrl: string;
    shot: { data: Buffer; mimeType: string };
    viewport: "desktop" | "mobile";
  },
): Promise<ScreenshotLink> {
  const contentType = input.shot.mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const extension = extensions[contentType];
  if (!extension) throw new Error(`A screenshot of type ${contentType} cannot be shared`);
  const expiry = Math.floor(deps.clock.now().getTime() / 1000) + SCREENSHOT_LINK_TTL_SECONDS;
  const id = `${expiry}-${randomBytes(32).toString("base64url")}`;
  await deps.storage.put(`${PREFIX}${id}`, input.shot.data, {
    contentType,
    contentLength: input.shot.data.byteLength,
  });
  return {
    url: `${input.baseUrl}${id}/screenshot-${input.viewport}.${extension}`,
    expiresAt: new Date(expiry * 1000).toISOString(),
  };
}

/** The screenshot behind `id`, or null when the id is malformed, expired or unknown. */
export async function readScreenshotLink(
  deps: Pick<ServiceDeps, "storage" | "clock">,
  id: string,
): Promise<SharedScreenshot | null> {
  if (!isLive(id, deps.clock.now())) return null;
  const object = await deps.storage.get(`${PREFIX}${id}`);
  if (!object) return null;
  const contentType = object.contentType ?? "";
  if (!extensions[contentType]) {
    object.body.destroy();
    return null;
  }
  return {
    body: object.body,
    contentType,
    ...(object.contentLength !== undefined && { contentLength: object.contentLength }),
  };
}

/** Deletes the shared screenshots that can no longer be read. Any number of processes may run it. */
export async function purgeScreenshotLinks(
  deps: Pick<ServiceDeps, "storage" | "clock">,
): Promise<{ deleted: number }> {
  const now = deps.clock.now();
  const keys = await deps.storage.list(PREFIX);
  const dead = keys.filter((key) => !isLive(key.slice(PREFIX.length), now));
  await deps.storage.delete(dead);
  return { deleted: dead.length };
}

/**
 * Deletes expired shared screenshots a minute after start and then every
 * `SCREENSHOT_LINK_TTL_SECONDS`. Returns a function that stops the schedule.
 */
export function scheduleScreenshotLinkCleanup(
  deps: Pick<ServiceDeps, "storage" | "clock" | "logger">,
): () => void {
  const run = () => {
    purgeScreenshotLinks(deps).then(
      (result) => {
        if (result.deleted > 0) deps.logger.info(result, "Expired screenshot links deleted");
      },
      (error: unknown) => deps.logger.error({ err: error }, "Screenshot link cleanup failed"),
    );
  };
  let repeat: NodeJS.Timeout | undefined;
  const first = setTimeout(() => {
    run();
    repeat = setInterval(run, SWEEP_INTERVAL_MS);
    repeat.unref();
  }, 60_000);
  first.unref();
  return () => {
    clearTimeout(first);
    clearInterval(repeat);
  };
}
