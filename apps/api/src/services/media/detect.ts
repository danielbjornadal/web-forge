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

/**
 * Text files, which have no signature to read: they are typed by the extension of their
 * name and then checked as a whole (`textProblem`). Stored byte for byte.
 */
const textTypes: Record<string, DetectedType> = {
  json: { kind: "document", mime: "application/json", ext: "json", raster: false },
  txt: { kind: "document", mime: "text/plain", ext: "txt", raster: false },
  csv: { kind: "document", mime: "text/csv", ext: "csv", raster: false },
};

/** The largest text file accepted, in bytes. */
export const MAX_TEXT_BYTES = 1024 * 1024;

/** Bytes read before deciding the type; enough for every accepted format's signature. */
export const SNIFF_BYTES = 16 * 1024;

/**
 * An XML prolog, comments and a doctype, then the `<svg` root element. No two parts may
 * match the same characters (a comment holds no `-->`, an internal subset no `]`, and only
 * one part takes the whitespace before a `>`), so each input matches one way only and the
 * test stays linear on hostile input.
 */
const svgStart =
  /^\uFEFF?\s*(?:<\?xml[^>]*\?>\s*)?(?:(?:<!--(?:(?!-->)[\s\S])*-->|<!DOCTYPE\s+svg[^>[]*(?:\[[^\]]*\]\s*)?>)\s*)*<svg[\s>]/i;

/**
 * The type of a file from its first bytes, never from a declared Content-Type. Only content
 * without a signature that is no SVG falls back to the extension of `filename`, for the
 * text types; `textProblem` then has to accept the whole file. Null when the content is
 * none of the accepted types.
 */
export async function detectMediaType(
  head: Uint8Array,
  filename?: string,
): Promise<DetectedType | null> {
  const sniffed = head.subarray(0, SNIFF_BYTES);
  const found = await fileTypeFromBuffer(sniffed);
  if (found && found.ext !== "xml") return accepted[found.ext] ?? null;
  const text = Buffer.from(sniffed).toString("utf8");
  if (svgStart.test(text)) return svgType;
  const ext = /\.([a-z0-9]+)$/i.exec(filename ?? "")?.[1]?.toLowerCase();
  return ext && Object.hasOwn(textTypes, ext) ? (textTypes[ext] ?? null) : null;
}

/** Whether `text` holds a control character other than tab, line feed and carriage return. */
function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f)
      return true;
  }
  return false;
}

/**
 * Why a file typed as text is refused, or null when it is accepted: it must be UTF-8
 * without control characters, and a JSON file must parse.
 */
export function textProblem(type: DetectedType, bytes: Uint8Array): string | null {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return "it is not UTF-8 text";
  }
  if (hasControlCharacter(text)) return "it holds control characters";
  if (type.ext === "json") {
    try {
      JSON.parse(text);
    } catch {
      return "it is not valid JSON";
    }
  }
  return null;
}

/** Whether a detected type is one of the text types. */
export function isTextType(type: DetectedType): boolean {
  return Object.values(textTypes).includes(type);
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
