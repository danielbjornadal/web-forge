import type { SiteDocument } from "@forge/schema";
import { sandboxedFileHeaders } from "./headers";
import type { MediaStore } from "./sources";

const variantFile = /^w(\d{1,5})\.(avif|webp|jpeg|png)$/;
const mimePattern = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;
const rangePattern = /^bytes=\d*-\d*$/;

/** `inline` or `attachment` with the file name, safe for any name. */
function disposition(kind: "inline" | "attachment", filename: string | undefined): string {
  if (!filename) return kind;
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

/**
 * Delivers a file of a media item the document refers to: `original`, or a
 * variant such as `w800.avif`. Keys the document does not reference are never
 * served. SVGs and every file that is not an image get a sandboxing
 * Content-Security-Policy; documents other than PDF are downloads.
 */
export async function serveMedia(
  store: MediaStore,
  document: SiteDocument,
  mediaId: string,
  file: string,
  options: { published: boolean; range?: string },
): Promise<Response> {
  const notFound = () => new Response("Not found", { status: 404 });
  const ref = document.media.find((media) => media.id === mediaId);
  if (!ref) return notFound();

  let key: string | undefined;
  let mime: string;
  if (file === "original") {
    key = ref.storageKey;
    mime = mimePattern.test(ref.mime) ? ref.mime.toLowerCase() : "application/octet-stream";
  } else {
    const match = variantFile.exec(file);
    const variant = match
      ? ref.variants?.find((v) => v.width === Number(match[1]) && v.format === match[2])
      : undefined;
    if (!variant) return notFound();
    key = variant.storageKey;
    mime = `image/${variant.format}`;
  }
  if (!key) return notFound();

  const range = options.range && rangePattern.test(options.range) ? options.range : undefined;
  const object = await store.get(key, range);
  if (object.kind === "missing") return notFound();
  if (object.kind === "unsatisfiable-range")
    return new Response(null, { status: 416, headers: { "Content-Range": "bytes */*" } });

  const headers = new Headers({
    "Content-Type": mime,
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
    "Cache-Control": options.published
      ? "public, max-age=31536000, immutable"
      : "private, no-store",
  });
  if (object.contentLength !== undefined)
    headers.set("Content-Length", String(object.contentLength));
  if (object.contentRange) headers.set("Content-Range", object.contentRange);
  if (object.etag) headers.set("ETag", object.etag);
  if (ref.kind !== "image" || mime === "image/svg+xml")
    for (const [name, value] of Object.entries(sandboxedFileHeaders)) headers.set(name, value);
  if (ref.kind === "document")
    headers.set(
      "Content-Disposition",
      disposition(mime === "application/pdf" ? "inline" : "attachment", ref.filename),
    );
  return new Response(object.body, { status: object.contentRange ? 206 : 200, headers });
}

/**
 * Delivers the site file whose path is `path`: the stored original of its media item, as
 * it was uploaded, with the media's content type (`charset=utf-8` for text). Files that
 * are not images, and SVGs, get the sandboxing Content-Security-Policy. Null when the
 * document has no file at `path`.
 */
export async function serveSiteFile(
  store: MediaStore,
  document: SiteDocument,
  path: string,
  options: { published: boolean },
): Promise<Response | null> {
  const file = document.site.files?.find((entry) => entry.path === path);
  if (!file) return null;
  const notFound = () => new Response("Not found", { status: 404 });
  const ref = document.media.find((media) => media.id === file.mediaId);
  if (!ref?.storageKey) return notFound();
  const object = await store.get(ref.storageKey);
  if (object.kind !== "found") return notFound();

  const mime = mimePattern.test(ref.mime) ? ref.mime.toLowerCase() : "application/octet-stream";
  const headers = new Headers({
    "Content-Type": mime.startsWith("text/") ? `${mime}; charset=utf-8` : mime,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": options.published ? "public, max-age=300" : "private, no-store",
  });
  if (object.contentLength !== undefined)
    headers.set("Content-Length", String(object.contentLength));
  if (object.etag) headers.set("ETag", object.etag);
  if (ref.kind !== "image" || mime === "image/svg+xml")
    for (const [name, value] of Object.entries(sandboxedFileHeaders)) headers.set(name, value);
  return new Response(object.body, { status: 200, headers });
}
