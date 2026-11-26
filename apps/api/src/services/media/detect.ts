import type { MediaKind } from "@forge/schema";
import { fileTypeFromBuffer } from "file-type";

export type DetectedType = {
  kind: MediaKind;
  mime: string;
  /** Extension of the stored original. */
  ext: string;
  /** Raster images get re-encoded without metadata and resized variants. */
  raster: boolean;
};

export const SVG_MIME = "image/svg+xml";

/** Accepted types, by the extension `file-type` reports for the content. */
const accepted: Record<string, DetectedType> = {
  jpg: { kind: "image", mime: "image/jpeg", ext: "jpg", raster: true },
  png: { kind: "image", mime: "image/png", ext: "png", raster: true },
  webp: { kind: "image", mime: "image/webp", ext: "webp", raster: true },
  avif: { kind: "image", mime: "image/avif", ext: "avif", raster: true },
  gif: { kind: "image", mime: "image/gif", ext: "gif", raster: true },
  pdf: { kind: "document", mime: "application/pdf", ext: "pdf", raster: false },
  mp4: { kind: "video", mime: "video/mp4", ext: "mp4", raster: false },
  webm: { kind: "video", mime: "video/webm", ext: "webm", raster: false },
  mp3: { kind: "audio", mime: "audio/mpeg", ext: "mp3", raster: false },
  ogg: { kind: "audio", mime: "audio/ogg", ext: "ogg", raster: false },
  oga: { kind: "audio", mime: "audio/ogg", ext: "ogg", raster: false },
  opus: { kind: "audio", mime: "audio/ogg", ext: "ogg", raster: false },
  wav: { kind: "audio", mime: "audio/wav", ext: "wav", raster: false },
  m4a: { kind: "audio", mime: "audio/mp4", ext: "m4a", raster: false },
};

const svgType: DetectedType = { kind: "image", mime: SVG_MIME, ext: "svg", raster: false };

/** Bytes read before deciding the type; enough for every accepted format's signature. */
export const SNIFF_BYTES = 16 * 1024;

/** An XML prolog, comments and a doctype, then the `<svg` root element. */
const svgStart =
  /^\uFEFF?\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE\s+svg[^>[]*(?:\[[\s\S]*?\])?\s*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i;

/**
 * The type of a file from its first bytes, never from its name or a declared
 * Content-Type. Null when the content is not one of the accepted types.
 */
export async function detectMediaType(head: Uint8Array): Promise<DetectedType | null> {
  const found = await fileTypeFromBuffer(head);
  if (found && found.ext !== "xml") return accepted[found.ext] ?? null;
  const text = Buffer.from(head).toString("utf8");
  return svgStart.test(text) ? svgType : null;
}

/** Markup that can run script or pull in other documents; an SVG holding any of it is refused. */
const unsafeSvg: { pattern: RegExp; reason: string }[] = [
  { pattern: /<script[\s>/]/i, reason: "a script element" },
  { pattern: /<foreignObject[\s>/]/i, reason: "a foreignObject element" },
  { pattern: /[\s"'/]on[a-z]+\s*=/i, reason: "an event handler attribute" },
  { pattern: /javascript\s*:/i, reason: "a javascript: address" },
  { pattern: /<!ENTITY/i, reason: "an entity declaration" },
  { pattern: /<(?:iframe|embed|object)[\s>/]/i, reason: "an embedded document" },
];

/** Why an SVG is unsafe to keep, or null when it holds none of the refused markup. */
export function unsafeSvgReason(text: string): string | null {
  for (const { pattern, reason } of unsafeSvg) if (pattern.test(text)) return reason;
  return null;
}
