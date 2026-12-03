import { mediaKinds } from "@forge/schema";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { AppError } from "../../errors";
import {
  deleteMedia,
  importMediaFromUrl,
  importMediaInputSchema,
  listMedia,
  listMediaInputSchema,
  type MediaView,
  reprocessMedia,
  updateMedia,
  updateMediaInputSchema,
  uploadMediaBytes,
} from "../../services/media/service";
import { mediaId, siteId } from "../inputs";
import { annotations, defineTool, type ToolContext } from "../tool";
import { mediaSummary } from "../views";

/** The largest file `forge_upload_media` takes in one call. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

const alt = z
  .string()
  .max(300)
  .describe("What the image shows, for people who cannot see it, in the site's language.");

const mediaOutput = z.looseObject({
  media: z.looseObject({ id: z.string(), kind: z.string() }),
  created: z.boolean(),
});

const imageFacts = (media: MediaView) => {
  if (!media.width) return "";
  const asJpeg = media.mime === "image/jpeg" && /\.png$/i.test(media.filename ?? "");
  return ` (${media.width}×${media.height}, ${media.mime}${asJpeg ? ": a photo PNG is stored as JPEG" : ""})`;
};

const stored = (result: { media: MediaView; created: boolean }) => ({
  summary: `${result.created ? "Stored" : "The site already has this file:"} ${result.media.kind} ${result.media.id}${imageFacts(result.media)}. Use it as { "mediaId": "${result.media.id}", "alt": "…" }.`,
  data: { media: mediaSummary(result.media), created: result.created },
});

export function registerMediaTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal } = ctx;

  defineTool(
    server,
    ctx,
    "forge_import_media",
    {
      title: "Import media from a URL",
      description:
        "Downloads an image, PDF, video or audio file, or a JSON, TXT or CSV file (typed by its name and stored byte for byte), from a public http(s) address into the site. Images are re-encoded without metadata and get resized AVIF and WebP copies, so pages load fast; a PNG photo is stored as JPEG on white (a thin transparent edge counts as opaque), while logos and PNGs with real transparency stay PNG. Import every image you keep, logo included, at the best resolution the source offers; never hotlink. The same file twice returns the existing item.",
      input: z.strictObject({
        siteId,
        url: importMediaInputSchema.shape.url.describe("A public http(s) address of the file."),
        alt: alt.optional(),
        filename: importMediaInputSchema.shape.filename.describe(
          "A file name; the last segment of the address when absent.",
        ),
      }),
      output: mediaOutput,
      annotations: { ...annotations.create, idempotentHint: true, openWorldHint: true },
    },
    async ({ siteId: site, ...input }) =>
      stored(await importMediaFromUrl(deps, principal, site, input)),
  );

  defineTool(
    server,
    ctx,
    "forge_upload_media",
    {
      title: "Upload media",
      description: `Stores a file sent as base64, at most ${MAX_UPLOAD_BYTES / 1024 / 1024} MB per call, for files forge_import_media cannot reach. JSON, TXT and CSV files are typed by the filename and stored byte for byte. Images are re-encoded and get resized copies like imports; a PNG photo is stored as JPEG, while PNGs with real transparency stay PNG.`,
      input: z.strictObject({
        siteId,
        data: z
          .base64()
          .max(Math.ceil(MAX_UPLOAD_BYTES / 3) * 4)
          .describe("The file's bytes, base64-encoded."),
        filename: z.string().max(255).optional().describe("The file's name, such as logo.svg."),
        alt: alt.optional(),
      }),
      output: mediaOutput,
      annotations: { ...annotations.create, idempotentHint: true },
    },
    async ({ siteId: site, data, ...meta }) => {
      const bytes = Buffer.from(data, "base64");
      if (bytes.byteLength > MAX_UPLOAD_BYTES)
        throw new AppError("payload_too_large", `A file may be at most ${MAX_UPLOAD_BYTES} bytes`, {
          maxBytes: MAX_UPLOAD_BYTES,
        });
      return stored(await uploadMediaBytes(deps, principal, site, { bytes, ...meta }));
    },
  );

  defineTool(
    server,
    ctx,
    "forge_list_media",
    {
      title: "List media",
      description: "The site's media, newest first, with size and alt text.",
      input: z.strictObject({
        siteId,
        kind: z.enum(mediaKinds).optional(),
        limit: listMediaInputSchema.shape.limit,
        offset: listMediaInputSchema.shape.offset,
      }),
      output: z.looseObject({
        media: z.array(z.looseObject({ id: z.string() })),
        total: z.number(),
      }),
      annotations: annotations.read,
    },
    async ({ siteId: site, ...input }) => {
      const { media, total } = await listMedia(deps, principal, site, input);
      return {
        summary: `${media.length} of ${total} media items`,
        data: { media: media.map(mediaSummary), total },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_update_media",
    {
      title: "Update media",
      description:
        "Changes a media item's alt text or file name; null removes one. The alt text here is the fallback for image fields that have none.",
      input: z.strictObject({
        siteId,
        mediaId,
        alt: updateMediaInputSchema.shape.alt,
        filename: updateMediaInputSchema.shape.filename,
      }),
      output: z.looseObject({ media: z.looseObject({ id: z.string() }) }),
      annotations: annotations.update,
    },
    async ({ siteId: site, mediaId: id, ...input }) => {
      const media = await updateMedia(deps, principal, site, id, input);
      return { summary: `Updated media ${media.id}.`, data: { media: mediaSummary(media) } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_reprocess_media",
    {
      title: "Reprocess media",
      description:
        "Rebuilds an image imported earlier with the current image rules: resized copies up to its full width, and a large PNG photo stored as JPEG. Use it when an image looks soft or is a multi-megabyte PNG photo, then publish again. The id, alt text and file name stay; the live site keeps the old files until the next publish. Only raster images (JPEG, PNG, WebP, AVIF, GIF).",
      input: z.strictObject({ siteId, mediaId }),
      output: z.looseObject({ media: z.looseObject({ id: z.string(), kind: z.string() }) }),
      annotations: annotations.update,
    },
    async ({ siteId: site, mediaId: id }) => {
      const media = await reprocessMedia(deps, principal, site, id);
      return {
        summary: `Rebuilt image ${media.id} (${media.width}×${media.height}, ${media.mime}, ${media.byteSize} bytes) with ${media.variants.length} resized copies. The live site keeps the old files until you publish again.`,
        data: { media: mediaSummary(media) },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_delete_media",
    {
      title: "Delete media",
      description:
        "Deletes a media item and its files. Refused with media_in_use, listing where, while the draft or the published site uses it.",
      input: z.strictObject({ siteId, mediaId }),
      output: z.looseObject({ deleted: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site, mediaId: id }) => {
      await deleteMedia(deps, principal, site, id);
      return { summary: `Deleted media ${id}.`, data: { deleted: id } };
    },
  );
}
