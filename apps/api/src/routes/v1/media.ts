import { Readable } from "node:stream";
import { Hono } from "hono";
import type { AppEnv } from "../../env";
import { AppError } from "../../errors";
import type { ServiceDeps } from "../../services/deps";
import { multipartBoundary, readMultipart } from "../../services/media/multipart";
import {
  deleteMedia,
  getMedia,
  importMediaFromUrl,
  listMedia,
  openMediaContent,
  updateMedia,
  uploadMedia,
} from "../../services/media/service";
import { failWhenStalled } from "../../services/media/stall";
import { readJson } from "./http";

const MAX_FORM_FIELD_BYTES = 64 * 1024;

function contentDisposition(kind: string, filename: string | null): string {
  const type = kind === "document" ? "attachment" : "inline";
  return filename ? `${type}; filename*=UTF-8''${encodeURIComponent(filename)}` : type;
}

export function mediaRoutes(deps: ServiceDeps) {
  const base = "/sites/:siteId/media";
  return (
    new Hono<AppEnv>()
      .get(base, async (c) =>
        c.json(await listMedia(deps, c.get("principal"), c.req.param("siteId"), c.req.query())),
      )
      /**
       * A file as `multipart/form-data` (a `file` part, optional `alt` and `filename` fields)
       * or as the raw body, with `?filename=` and `?alt=` in the query.
       */
      .post(base, async (c) => {
        const sent = c.req.raw.body;
        if (!sent) throw new AppError("validation_failed", "Send the file in the request body");
        const boundary = multipartBoundary(c.req.header("content-type"));
        const result = await uploadMedia(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          async (ingest, limits) => {
            const body = failWhenStalled(sent);
            const largest = Math.max(limits.image, limits.document, limits.audio, limits.video);
            const declared = Number(c.req.header("content-length"));
            if (Number.isFinite(declared) && declared > largest + MAX_FORM_FIELD_BYTES * 4)
              throw new AppError("payload_too_large", `A file may be at most ${largest} bytes`, {
                maxBytes: largest,
              });
            if (boundary) {
              let partName: string | undefined;
              const { fields, file } = await readMultipart(
                body,
                boundary,
                {
                  maxBodyBytes: largest + MAX_FORM_FIELD_BYTES * 4,
                  maxFieldBytes: MAX_FORM_FIELD_BYTES,
                  maxParts: 8,
                },
                (part) => {
                  partName = part.filename;
                  return ingest(part.stream, part.filename);
                },
              );
              if (!file) throw new AppError("validation_failed", "The form has no file part");
              return { file, filename: fields.filename ?? partName, alt: fields.alt };
            }
            const file = await ingest(
              Readable.fromWeb(body as import("node:stream/web").ReadableStream<Uint8Array>),
              c.req.query("filename"),
            );
            return { file, filename: c.req.query("filename"), alt: c.req.query("alt") };
          },
        );
        return c.json(result, result.created ? 201 : 200);
      })
      .post(`${base}/import`, async (c) => {
        const result = await importMediaFromUrl(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          (await readJson(c)) as Parameters<typeof importMediaFromUrl>[3],
        );
        return c.json(result, result.created ? 201 : 200);
      })
      .get(`${base}/:mediaId`, async (c) => {
        const { siteId, mediaId } = c.req.param();
        return c.json({ media: await getMedia(deps, c.get("principal"), siteId, mediaId) });
      })
      .patch(`${base}/:mediaId`, async (c) => {
        const { siteId, mediaId } = c.req.param();
        const body = (await readJson(c)) as Parameters<typeof updateMedia>[4];
        return c.json({
          media: await updateMedia(deps, c.get("principal"), siteId, mediaId, body),
        });
      })
      .delete(`${base}/:mediaId`, async (c) => {
        const { siteId, mediaId } = c.req.param();
        await deleteMedia(deps, c.get("principal"), siteId, mediaId);
        return c.body(null, 204);
      })
      /** The file itself (`?variant=w960.webp` for a resized copy), with headers that keep it inert. */
      .get(`${base}/:mediaId/content`, async (c) => {
        const { siteId, mediaId } = c.req.param();
        const content = await openMediaContent(
          deps,
          c.get("principal"),
          siteId,
          mediaId,
          c.req.query("variant") ?? "original",
        );
        const headers: Record<string, string> = {
          "content-type": content.contentType,
          "content-disposition": contentDisposition(content.kind, content.filename),
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          "x-content-type-options": "nosniff",
          "cache-control": "private, max-age=3600",
        };
        if (content.contentLength !== undefined)
          headers["content-length"] = String(content.contentLength);
        return new Response(Readable.toWeb(content.body) as ReadableStream, {
          status: 200,
          headers,
        });
      })
  );
}
