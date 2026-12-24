import { buffer } from "node:stream/consumers";
import type { ContentBlock, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { AppError } from "../../errors";
import { mediaSummary } from "../../operations/views";
import {
  getMedia,
  type MediaView,
  openMediaContent,
  uploadMediaBytes,
} from "../../services/media/service";
import { annotations, defineTool, siteId, type ToolContext } from "../tool";

/** The largest file `forge_upload_media` takes in one call. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** The largest PDF `forge_get_media` answers. */
const MAX_PDF_BYTES = 10 * 1024 * 1024;
/** The widest copy of an image it shows. */
const SHOWN_IMAGE_WIDTH = 1600;
/** The longest text it answers in full; a longer one comes back cut. */
const MAX_TEXT_CHARS = 64_000;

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

/** The file name of the largest WebP copy that is not too wide to show. */
function shownCopy(media: MediaView): string | undefined {
  const [largest] = media.variants
    .filter((v) => v.format === "webp" && v.width <= SHOWN_IMAGE_WIDTH)
    .toSorted((a, b) => b.width - a.width);
  return largest?.storageKey.split("/").pop();
}

const isText = (media: MediaView) =>
  media.mime === "image/svg+xml" ||
  media.mime === "application/json" ||
  media.mime.startsWith("text/");

export function registerMediaTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal } = ctx;

  /** The file as an agent can take it in, or null with why it is left out. */
  async function shown(
    site: string,
    media: MediaView,
  ): Promise<{ content: ContentBlock | null; note: string }> {
    const read = async (variant?: string) =>
      buffer((await openMediaContent(deps, principal, site, media.id, variant)).body);
    const copy = shownCopy(media);
    if (copy) {
      const data = (await read(copy)).toString("base64");
      return {
        content: { type: "image", data, mimeType: "image/webp" },
        note: "shown as a resized copy",
      };
    }
    if (isText(media)) {
      const text = (await read()).toString("utf8");
      const cut = text.length > MAX_TEXT_CHARS;
      return {
        content: { type: "text", text: cut ? `${text.slice(0, MAX_TEXT_CHARS)}…` : text },
        note: cut ? `its first ${MAX_TEXT_CHARS} characters` : "its text in full",
      };
    }
    if (media.mime === "application/pdf" && media.byteSize <= MAX_PDF_BYTES) {
      const blob = (await read()).toString("base64");
      const uri = `forge://sites/${site}/media/${media.id}`;
      return {
        content: { type: "resource", resource: { uri, mimeType: media.mime, blob } },
        note: "attached",
      };
    }
    return { content: null, note: "details only: the file is too large or not one to show" };
  }

  defineTool(
    server,
    ctx,
    "forge_upload_media",
    {
      title: "Upload media",
      description: `Stores a file sent as base64, at most ${MAX_UPLOAD_BYTES / 1024 / 1024} MB per call, for files importMedia cannot reach. JSON, TXT and CSV files are typed by the filename and stored byte for byte. Images are re-encoded and get resized copies like imports; a PNG photo is stored as JPEG, while PNGs with real transparency stay PNG.`,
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
    "forge_get_media",
    {
      title: "Get media",
      description: `One media item with its file: an image as a copy at most ${SHOWN_IMAGE_WIDTH} pixels wide, SVG, JSON, TXT and CSV as text, a PDF up to ${MAX_PDF_BYTES / 1024 / 1024} MB as a file. Video, audio and larger PDFs answer their details only. Use it to see what an image shows before you write its alt text or place it.`,
      input: z.strictObject({
        siteId,
        mediaId: z.string().describe("The media item's id, from listMedia."),
      }),
      output: z.looseObject({ media: z.looseObject({ id: z.string(), kind: z.string() }) }),
      annotations: annotations.read,
    },
    async ({ siteId: site, mediaId: id }) => {
      const media = await getMedia(deps, principal, site, id);
      const { content, note } = await shown(site, media);
      return {
        summary: `${media.kind} ${media.id}${imageFacts(media)}, ${media.byteSize} bytes, ${note}.`,
        content: content ? [content] : [],
        data: { media: mediaSummary(media) },
      };
    },
  );
}
