import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import type { Readable } from "node:stream";
import {
  and,
  asc,
  collectionItems,
  collections,
  count,
  desc,
  eq,
  type Media,
  media,
  pages,
  sites,
  snapshots,
  sql,
} from "@forge/db";
import { type IssuePath, type MediaVariant, mediaKinds } from "@forge/schema";
import { z } from "zod";
import { authorizeSite, type SiteRow } from "../../auth/authorize";
import type { Principal } from "../../auth/principal";
import { AppError } from "../../errors";
import { recordAudit } from "../audit";
import { hasChange, noChange } from "../changes";
import { type DbOrTx, isUuid, pgErrorCode, UNIQUE_VIOLATION } from "../db";
import type { MediaKindLimits, ServiceDeps } from "../deps";
import { touchDraft } from "../draft";
import { workSlots } from "../work-slots";
import { SVG_MIME } from "./detect";
import { discardBody, fetchPublicUrl, nodeFetchTransport } from "./fetch-url";
import { type ProcessedImage, processImage } from "./images";
import { type IngestedFile, ingestStream } from "./ingest";
import { type MediaStorage, mediaFolder, originalKey, variantKey } from "./storage";

export type MediaView = {
  id: string;
  kind: Media["kind"];
  mime: string;
  width: number | null;
  height: number | null;
  alt: string | null;
  filename: string | null;
  byteSize: number;
  sha256: string;
  sourceUrl: string | null;
  storageKey: string;
  variants: MediaVariant[];
  createdAt: string;
  updatedAt: string;
};

export function mediaView(row: Media): MediaView {
  return {
    id: row.id,
    kind: row.kind,
    mime: row.mime,
    width: row.width,
    height: row.height,
    alt: row.alt,
    filename: row.originalFilename,
    byteSize: row.byteSize,
    sha256: row.sha256,
    sourceUrl: row.sourceUrl,
    storageKey: row.storageKey,
    variants: row.variants,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const mediaNotFound = () => new AppError("not_found", "Media not found");

const altSchema = z.string().max(300);

/** The last segment of a name or path, without control characters, at most 255 characters. */
export function cleanFilename(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const base = name.split(/[/\\]/).pop() ?? "";
  const printable = [...base].filter((ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code > 0x1f && code !== 0x7f;
  });
  const clean = printable.join("").trim().slice(0, 255);
  return clean || undefined;
}

/**
 * Uploads, imports and rebuilds at once, over all workspaces and of one. Each keeps its files
 * in the temporary directory until they are stored, so more at once could fill it.
 */
const intakeSlots = workSlots({ max: 8, perOwner: 2, maxWaiting: 60, maxWaitingPerOwner: 20 });

const sizeOf = (byteSize: number, variants: MediaVariant[]) =>
  variants.reduce((sum, variant) => sum + variant.byteSize, byteSize);

/** Refuses `added` more bytes when the media of the site's workspace would then take more than they may. */
async function requireRoom(
  db: DbOrTx,
  settings: Pick<ServiceDeps, "media">["media"],
  site: SiteRow,
  added: number,
): Promise<void> {
  if (added <= 0) return;
  const maxBytes = settings.maxWorkspaceBytes;
  const [row] = await db
    .select({
      bytes: sql<string>`coalesce(sum(${media.byteSize} + ${media.retainedBytes} + (
        select coalesce(sum((v->>'byteSize')::bigint), 0) from jsonb_array_elements(${media.variants}) v
      )), 0)`,
    })
    .from(media)
    .innerJoin(sites, eq(sites.id, media.siteId))
    .where(eq(sites.workspaceId, site.workspaceId));
  if (Number(row?.bytes ?? 0) + added > maxBytes)
    throw new AppError("conflict", `A workspace's media may take at most ${maxBytes} bytes`, {
      reason: "storage_limit",
      maxBytes,
    });
}

/** `requireRoom` for a file about to be recorded, one at a time per workspace until `tx` ends. */
async function claimRoom(tx: DbOrTx, settings: ServiceDeps["media"], site: SiteRow, added: number) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`forge:workspace-media:${site.workspaceId}`}))`,
  );
  await requireRoom(tx, settings, site, added);
}

export type MediaMeta = { filename?: string | undefined; alt?: string | undefined };

/** Writes a local file to storage and adds its key to `written`. */
async function putFile(
  storage: MediaStorage,
  written: string[],
  key: string,
  file: { path: string; mime: string; byteSize: number },
): Promise<void> {
  await storage.put(key, createReadStream(file.path), {
    contentType: file.mime,
    contentLength: file.byteSize,
  });
  written.push(key);
}

/** Writes a processed image's variants to storage, adding their keys to `written`. */
async function putVariants(
  storage: MediaStorage,
  written: string[],
  ids: { siteId: string; mediaId: string; build?: string },
  image: ProcessedImage,
): Promise<MediaVariant[]> {
  const variants: MediaVariant[] = [];
  for (const v of image.variants) {
    const key = variantKey(ids.siteId, ids.mediaId, v.width, v.format, ids.build);
    await putFile(storage, written, key, v);
    variants.push({
      format: v.format,
      width: v.width,
      height: v.height,
      byteSize: v.byteSize,
      storageKey: key,
    });
  }
  return variants;
}

/** Stores an ingested file for the site, or returns the site's media with the same bytes. */
async function storeMedia(
  deps: Pick<ServiceDeps, "db" | "storage" | "logger" | "media">,
  principal: Principal,
  site: SiteRow,
  file: IngestedFile,
  meta: MediaMeta & { sourceUrl?: string },
): Promise<{ media: MediaView; created: boolean }> {
  const alt = meta.alt === undefined ? undefined : altSchema.parse(meta.alt);
  const findExisting = async () => {
    const [row] = await deps.db
      .select()
      .from(media)
      .where(and(eq(media.siteId, site.id), eq(media.sha256, file.sha256)));
    return row;
  };
  const existing = await findExisting();
  if (existing) return { media: mediaView(existing), created: false };

  const mediaId = randomUUID();
  const { type } = file;
  const stored: string[] = [];
  try {
    let width: number | null = null;
    let height: number | null = null;
    let byteSize = file.byteSize;
    let mime = type.mime;
    let key = originalKey(site.id, mediaId, type.ext);
    let variants: MediaVariant[] = [];
    if (type.raster) {
      const image = await processImage(file.path, type, file.dir, deps.media.maxImagePixels);
      width = image.original.width;
      height = image.original.height;
      byteSize = image.original.byteSize;
      mime = image.stored.mime;
      key = originalKey(site.id, mediaId, image.stored.ext);
      await putFile(deps.storage, stored, key, { ...image.original, mime });
      variants = await putVariants(deps.storage, stored, { siteId: site.id, mediaId }, image);
    } else {
      await putFile(deps.storage, stored, key, { path: file.path, mime, byteSize });
    }

    const row = await deps.db.transaction(async (tx) => {
      await claimRoom(tx, deps.media, site, sizeOf(byteSize, variants));
      const [inserted] = await tx
        .insert(media)
        .values({
          id: mediaId,
          siteId: site.id,
          kind: type.kind,
          sha256: file.sha256,
          storageKey: key,
          mime,
          byteSize,
          width,
          height,
          alt: alt ?? null,
          originalFilename: cleanFilename(meta.filename) ?? null,
          sourceUrl: meta.sourceUrl ?? null,
          variants,
        })
        .returning();
      if (!inserted) throw new Error("Insert returned no row");
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId: site.id,
        action: "media.create",
        details: { mediaId, kind: type.kind, byteSize, variants: variants.length },
      });
      return inserted;
    });
    return { media: mediaView(row), created: true };
  } catch (error) {
    await deps.storage.delete(stored).catch((err: unknown) => {
      deps.logger.warn({ err, mediaId }, "Could not remove the files of a failed upload");
    });
    if (pgErrorCode(error) === UNIQUE_VIOLATION) {
      const winner = await findExisting();
      if (winner) return { media: mediaView(winner), created: false };
    }
    throw error;
  }
}

/**
 * What a caller of `uploadMedia` reads the file with: the stream, with the file's name when
 * it is known (text files are typed by it), and the byte caps per kind.
 */
export type ReceiveUpload = (
  ingest: (
    body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
    filename?: string,
  ) => Promise<IngestedFile>,
  limits: MediaKindLimits,
) => Promise<{ file: IngestedFile } & MediaMeta>;

/**
 * Stores a file sent by the caller. The site is authorised before `receive` reads a
 * byte; `receive` streams the body through `ingest`, which types it by content and
 * enforces the byte cap. Images are re-encoded without metadata and get variants. Refused
 * with `storage_limit` when the workspace's media take what they may.
 * Bytes the site already has return the existing media (`created: false`).
 */
export async function uploadMedia(
  deps: Pick<ServiceDeps, "db" | "storage" | "logger" | "media" | "limits">,
  principal: Principal,
  siteId: string,
  receive: ReceiveUpload,
): Promise<{ media: MediaView; created: boolean }> {
  const site = await authorizeSite(deps.db, principal, siteId, "media");
  deps.limits?.take(principal, "media");
  await requireRoom(deps.db, deps.media, site, 1);
  return intakeSlots.run(new Set([site.workspaceId]), () => takeIn(deps, principal, site, receive));
}

async function takeIn(
  deps: Pick<ServiceDeps, "db" | "storage" | "logger" | "media">,
  principal: Principal,
  site: SiteRow,
  receive: ReceiveUpload,
): Promise<{ media: MediaView; created: boolean }> {
  const limits = deps.media.maxBytes;
  // A body can fail after its file was taken in, such as a later part of a malformed form.
  const ingested: IngestedFile[] = [];
  let received: Awaited<ReturnType<ReceiveUpload>>;
  try {
    received = await receive(async (body, filename) => {
      const ingestedFile = await ingestStream(body, limits, filename);
      ingested.push(ingestedFile);
      return ingestedFile;
    }, limits);
  } catch (error) {
    await Promise.all(ingested.map((ingestedFile) => ingestedFile.cleanup()));
    throw error;
  }
  const { file, ...meta } = received;
  try {
    return await storeMedia(deps, principal, site, file, meta);
  } finally {
    await file.cleanup();
  }
}

/** Stores a file held in memory, such as one an MCP tool received as base64. */
export async function uploadMediaBytes(
  deps: Pick<ServiceDeps, "db" | "storage" | "logger" | "media" | "limits">,
  principal: Principal,
  siteId: string,
  input: { bytes: Uint8Array } & MediaMeta,
): Promise<{ media: MediaView; created: boolean }> {
  return uploadMedia(deps, principal, siteId, async (ingest) => ({
    file: await ingest([input.bytes], input.filename),
    filename: input.filename,
    alt: input.alt,
  }));
}

export const importMediaInputSchema = z.strictObject({
  url: z.string().min(1).max(2000),
  alt: altSchema.optional(),
  /** Defaults to the last segment of the address. */
  filename: z.string().max(255).optional(),
});

/**
 * Downloads a file from a public http(s) address and stores it like an upload. The
 * address, every redirect and every resolved IP address are checked first (no private,
 * loopback or link-local targets, default ports only), and the whole download has a
 * time limit and the byte cap of its kind.
 */
export async function importMediaFromUrl(
  deps: Pick<ServiceDeps, "db" | "storage" | "logger" | "media" | "fetchTransport" | "limits">,
  principal: Principal,
  siteId: string,
  input: z.input<typeof importMediaInputSchema>,
): Promise<{ media: MediaView; created: boolean }> {
  const data = importMediaInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "media");
  deps.limits?.take(principal, "media");
  await requireRoom(deps.db, deps.media, site, 1);
  return intakeSlots.run(new Set([site.workspaceId]), () => download(deps, principal, site, data));
}

async function download(
  deps: Pick<ServiceDeps, "db" | "storage" | "logger" | "media" | "fetchTransport">,
  principal: Principal,
  site: SiteRow,
  data: z.output<typeof importMediaInputSchema>,
): Promise<{ media: MediaView; created: boolean }> {
  const limits = deps.media.maxBytes;
  const signal = AbortSignal.timeout(deps.media.fetch.timeoutMs);
  const { url, response } = await fetchPublicUrl(
    data.url,
    deps.fetchTransport ?? nodeFetchTransport,
    { ...deps.media.fetch, maxRedirects: 3 },
    signal,
  );
  const declared = Number(response.headers["content-length"]);
  const largest = Math.max(limits.image, limits.document, limits.audio, limits.video);
  if (Number.isFinite(declared) && declared > largest) {
    discardBody(response.body);
    throw new AppError("payload_too_large", `A file may be at most ${largest} bytes`, {
      maxBytes: largest,
    });
  }
  const segment = url.pathname.split("/").pop() ?? "";
  let fromPath = segment;
  try {
    fromPath = decodeURIComponent(segment);
  } catch {}
  const filename = data.filename ?? fromPath;
  let file: IngestedFile;
  try {
    file = await ingestStream(response.body, limits, filename);
  } catch (error) {
    discardBody(response.body);
    if (error instanceof AppError) throw error;
    throw new AppError(
      "fetch_failed",
      signal.aborted ? "The download timed out" : "The download was interrupted",
    );
  }
  try {
    return await storeMedia(deps, principal, site, file, {
      filename,
      alt: data.alt,
      sourceUrl: data.url,
    });
  } finally {
    await file.cleanup();
  }
}

export const listMediaInputSchema = z.strictObject({
  kind: z.enum(mediaKinds).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export async function listMedia(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  input: z.input<typeof listMediaInputSchema> = {},
): Promise<{ media: MediaView[]; total: number }> {
  const data = listMediaInputSchema.parse(input);
  await authorizeSite(deps.db, principal, siteId, "read");
  const where = and(eq(media.siteId, siteId), data.kind ? eq(media.kind, data.kind) : undefined);
  const rows = await deps.db
    .select()
    .from(media)
    .where(where)
    .orderBy(desc(media.createdAt), asc(media.id))
    .limit(data.limit)
    .offset(data.offset);
  const [total] = await deps.db.select({ n: count() }).from(media).where(where);
  return { media: rows.map(mediaView), total: total?.n ?? 0 };
}

async function findMedia(db: DbOrTx, siteId: string, mediaId: string): Promise<Media> {
  if (!isUuid(mediaId)) throw mediaNotFound();
  const [row] = await db
    .select()
    .from(media)
    .where(and(eq(media.siteId, siteId), eq(media.id, mediaId)));
  if (!row) throw mediaNotFound();
  return row;
}

export async function getMedia(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  mediaId: string,
): Promise<MediaView> {
  await authorizeSite(deps.db, principal, siteId, "read");
  return mediaView(await findMedia(deps.db, siteId, mediaId));
}

export const updateMediaInputSchema = z.strictObject({
  /** `null` removes it. */
  alt: altSchema.nullable().optional(),
  filename: z.string().max(255).nullable().optional(),
});

export async function updateMedia(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  mediaId: string,
  input: z.input<typeof updateMediaInputSchema>,
): Promise<MediaView> {
  const data = updateMediaInputSchema.refine(hasChange, noChange).parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "media");
  return deps.db.transaction(async (tx) => {
    await touchDraft(tx, siteId);
    const current = await findMedia(tx, siteId, mediaId);
    const [row] = await tx
      .update(media)
      .set({
        ...(data.alt !== undefined && { alt: data.alt }),
        ...(data.filename !== undefined && {
          originalFilename: data.filename === null ? null : (cleanFilename(data.filename) ?? null),
        }),
      })
      .where(eq(media.id, current.id))
      .returning();
    if (!row) throw mediaNotFound();
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId,
      action: "media.update",
      details: { mediaId, fields: Object.keys(data) },
    });
    return mediaView(row);
  });
}

/** The stored original is read whatever the upload caps are today; it passed them once. */
const uncapped = {
  image: Number.POSITIVE_INFINITY,
  document: Number.POSITIVE_INFINITY,
  audio: Number.POSITIVE_INFINITY,
  video: Number.POSITIVE_INFINITY,
};

/**
 * Rebuilds a raster image from its stored original with the current rules of
 * `processImage`: variants at every width up to its own, and a photo PNG stored as JPEG.
 * A JPEG, WebP or AVIF original is kept as it is, since encoding it again loses detail;
 * only its variants are made again. The new files go under a folder of their own, and
 * the row is updated in place, keeping its id, alt text and file name. The draft is
 * touched, so the next publish refers to the new files.
 *
 * The old files stay in storage while a snapshot refers to them, as the live site serves
 * them until the next publish; files no snapshot refers to are removed.
 */
export async function reprocessMedia(
  deps: Pick<ServiceDeps, "db" | "storage" | "logger" | "media" | "limits">,
  principal: Principal,
  siteId: string,
  mediaId: string,
): Promise<MediaView> {
  const site = await authorizeSite(deps.db, principal, siteId, "media");
  deps.limits?.take(principal, "media");
  return intakeSlots.run(new Set([site.workspaceId]), async () => {
    const row = await findMedia(deps.db, siteId, mediaId);
    if (row.kind !== "image" || row.mime === SVG_MIME)
      throw new AppError(
        "validation_failed",
        "Only raster images (JPEG, PNG, WebP, AVIF, GIF) can be reprocessed",
        { kind: row.kind, mime: row.mime },
      );
    return rebuild(deps, principal, site, row);
  });
}

/** The files of an item with their sizes, by key. */
const filesOf = (row: Pick<Media, "storageKey" | "byteSize" | "variants">) =>
  new Map([
    [row.storageKey, row.byteSize],
    ...row.variants.map((v) => [v.storageKey, v.byteSize] as const),
  ]);

/** Whether a snapshot of the site refers to the file. */
async function inSnapshot(db: DbOrTx, siteId: string, key: string): Promise<boolean> {
  const [row] = await db
    .select({ id: snapshots.id })
    .from(snapshots)
    .where(and(eq(snapshots.siteId, siteId), sql`strpos(${snapshots.document}::text, ${key}) > 0`))
    .limit(1);
  return row !== undefined;
}

async function rebuild(
  deps: Pick<ServiceDeps, "db" | "storage" | "logger" | "media">,
  principal: Principal,
  site: SiteRow,
  row: Media,
): Promise<MediaView> {
  const siteId = site.id;
  const mediaId = row.id;
  const object = await deps.storage.get(row.storageKey);
  if (!object) throw new AppError("not_found", "The media file is missing");
  const file = await ingestStream(object.body, uncapped);
  const build = randomUUID();
  const written: string[] = [];
  try {
    const image = await processImage(file.path, file.type, file.dir, deps.media.maxImagePixels, {
      keepLossyOriginal: true,
    });
    const kept = image.original.path === file.path;
    const key = kept ? row.storageKey : originalKey(site.id, row.id, image.stored.ext, build);
    if (!kept) await putFile(deps.storage, written, key, { ...image.original, ...image.stored });
    const variants = await putVariants(
      deps.storage,
      written,
      { siteId: site.id, mediaId: row.id, build },
      image,
    );
    const changes = {
      storageKey: key,
      mime: image.stored.mime,
      byteSize: image.original.byteSize,
      width: image.original.width,
      height: image.original.height,
      variants,
    };
    const present = filesOf(changes);
    const replaced = [...filesOf(row)].filter(([file]) => !present.has(file));
    const { updated, unused } = await deps.db.transaction(async (tx) => {
      await touchDraft(tx, siteId);
      const current = await findMedia(tx, siteId, mediaId);
      if (![...filesOf(current).keys()].every((file) => filesOf(row).has(file)))
        throw new AppError("conflict", "The image was rebuilt meanwhile", {
          reason: "media_changed",
        });
      // A snapshot holds every file of an item or none, so one of them tells.
      const [first] = replaced;
      const shown = first !== undefined && (await inSnapshot(tx, siteId, first[0]));
      const retained = shown ? replaced.reduce((sum, [, bytes]) => sum + bytes, 0) : 0;
      await claimRoom(
        tx,
        deps.media,
        site,
        sizeOf(changes.byteSize, variants) + retained - sizeOf(row.byteSize, row.variants),
      );
      const [updated] = await tx
        .update(media)
        .set({ ...changes, retainedBytes: current.retainedBytes + retained })
        .where(and(eq(media.siteId, siteId), eq(media.id, row.id)))
        .returning();
      if (!updated) throw mediaNotFound();
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId,
        action: "media.reprocess",
        details: {
          mediaId: row.id,
          mime: changes.mime,
          byteSize: changes.byteSize,
          variants: variants.length,
          previousMime: row.mime,
          previousByteSize: row.byteSize,
        },
      });
      return { updated, unused: shown ? [] : replaced.map(([file]) => file) };
    });
    await deps.storage.delete(unused).catch((err: unknown) => {
      deps.logger.warn({ err, mediaId }, "Could not remove the files a rebuild replaced");
    });
    return mediaView(updated);
  } catch (error) {
    await deps.storage.delete(written).catch((err: unknown) => {
      deps.logger.warn({ err, mediaId }, "Could not remove the files of a failed reprocess");
    });
    throw error;
  } finally {
    await file.cleanup();
  }
}

export type MediaUsage =
  | { in: "settings"; path: IssuePath }
  | { in: "page"; pageId: string; pagePath: string; path: IssuePath }
  | { in: "item"; collectionId: string; itemId: string; path: IssuePath }
  | { in: "published_snapshot"; snapshotId: string; path: IssuePath };

function pathsTo(value: unknown, mediaId: string, at: IssuePath = []): IssuePath[] {
  if (Array.isArray(value)) return value.flatMap((item, i) => pathsTo(item, mediaId, [...at, i]));
  if (!value || typeof value !== "object") return [];
  const found: IssuePath[] = [];
  for (const [key, child] of Object.entries(value)) {
    if (key === "mediaId" && child === mediaId) found.push(at);
    else found.push(...pathsTo(child, mediaId, [...at, key]));
  }
  return found;
}

/** Where the site's draft and its published snapshot refer to a media item. */
export async function mediaUsage(
  db: DbOrTx,
  site: SiteRow,
  mediaId: string,
): Promise<MediaUsage[]> {
  const like = `%${mediaId}%`;
  const usages: MediaUsage[] = pathsTo(site.settings, mediaId).map((path) => ({
    in: "settings",
    path,
  }));
  const pageRows = await db
    .select({ id: pages.id, path: pages.path, doc: pages.doc })
    .from(pages)
    .where(and(eq(pages.siteId, site.id), sql`${pages.doc}::text like ${like}`));
  for (const page of pageRows)
    for (const path of pathsTo(page.doc, mediaId))
      usages.push({ in: "page", pageId: page.id, pagePath: page.path, path });
  const itemRows = await db
    .select({
      id: collectionItems.id,
      collectionId: collectionItems.collectionId,
      data: collectionItems.data,
    })
    .from(collectionItems)
    .innerJoin(collections, eq(collections.id, collectionItems.collectionId))
    .where(and(eq(collections.siteId, site.id), sql`${collectionItems.data}::text like ${like}`));
  for (const item of itemRows)
    for (const path of pathsTo(item.data, mediaId))
      usages.push({ in: "item", collectionId: item.collectionId, itemId: item.id, path });
  if (site.publishedSnapshotId) {
    const [snapshot] = await db
      .select({ document: snapshots.document })
      .from(snapshots)
      .where(and(eq(snapshots.siteId, site.id), eq(snapshots.id, site.publishedSnapshotId)));
    if (snapshot?.document.media.some((m) => m.id === mediaId))
      usages.push({
        in: "published_snapshot",
        snapshotId: site.publishedSnapshotId,
        path: ["media"],
      });
  }
  return usages;
}

/**
 * Deletes a media item and its files, those of earlier rebuilds too. Refused with `media_in_use`, listing where, while
 * the draft or the published snapshot refers to it.
 */
export async function deleteMedia(
  deps: Pick<ServiceDeps, "db" | "storage" | "logger">,
  principal: Principal,
  siteId: string,
  mediaId: string,
): Promise<void> {
  await authorizeSite(deps.db, principal, siteId, "media");
  const removed = await deps.db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!site) throw new AppError("not_found", "Site not found");
    const row = await findMedia(tx, siteId, mediaId);
    const usages = await mediaUsage(tx, site, row.id);
    if (usages.length > 0)
      throw new AppError("media_in_use", "The site still uses this media", { usages });
    await tx.delete(media).where(eq(media.id, row.id));
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId,
      action: "media.delete",
      details: { mediaId: row.id },
    });
    return row;
  });
  try {
    const folder = mediaFolder(removed.siteId, removed.id);
    await deps.storage.delete(await deps.storage.list(`${folder}/`));
  } catch (err) {
    deps.logger.warn({ err, mediaId }, "Could not remove the files of deleted media");
  }
}

export type MediaContent = {
  body: Readable;
  contentType: string;
  contentLength: number | undefined;
  filename: string | null;
  kind: Media["kind"];
};

/** The file of a media item: `original`, or a variant such as `w960.webp`. */
export async function openMediaContent(
  deps: Pick<ServiceDeps, "db" | "storage">,
  principal: Principal,
  siteId: string,
  mediaId: string,
  variant = "original",
): Promise<MediaContent> {
  await authorizeSite(deps.db, principal, siteId, "read");
  const row = await findMedia(deps.db, siteId, mediaId);
  let key = row.storageKey;
  let contentType = row.mime;
  if (variant !== "original") {
    const match = row.variants.find((v) => v.storageKey.endsWith(`/${variant}`));
    if (!match) throw new AppError("not_found", "The media has no such variant");
    key = match.storageKey;
    contentType = `image/${match.format}`;
  }
  const object = await deps.storage.get(key);
  if (!object) throw new AppError("not_found", "The media file is missing");
  return {
    body: object.body,
    contentType,
    contentLength: object.contentLength,
    filename: row.originalFilename,
    kind: row.kind,
  };
}
