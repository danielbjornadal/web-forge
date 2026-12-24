import { reviewsSchema, siteDocumentSchema } from "@forge/schema";
import { z } from "zod";
import { TtlCache } from "../cache";
import type { Logger } from "../logger";
import type { DocumentSource, PreviewResult } from "../sources";

/** How long a draft is reused for the same token: long enough for one page and its images. */
const PREVIEW_TTL_MS = 3_000;
/** The most draft JSON the cache holds, in characters; parsed, it takes several times that. */
const PREVIEW_CACHE_CHARS = 32 * 1024 * 1024;

const responseSchema = z.object({
  siteId: z.string().min(1),
  document: siteDocumentSchema,
  issues: z
    .array(
      z.object({
        path: z.array(z.union([z.string(), z.number()])),
        code: z.string(),
        message: z.string(),
      }),
    )
    .default([]),
  reviews: reviewsSchema.optional(),
});

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Draft documents from the content API: `GET <apiUrl>/v1/preview/document` with
 * `Authorization: Preview <token>`. A 401 means the token is invalid; any other
 * failure, or no answer within `timeoutMs`, leaves the preview unavailable.
 */
export function createApiPreviewSource(options: {
  apiUrl: string;
  logger: Logger;
  timeoutMs: number;
  fetch?: typeof fetch;
}): Pick<DocumentSource, "preview"> {
  const cache = new TtlCache<Promise<PreviewResult>>(
    PREVIEW_TTL_MS,
    1_000,
    Date.now,
    PREVIEW_CACHE_CHARS,
  );
  const doFetch = options.fetch ?? fetch;

  async function load(token: string): Promise<{ result: PreviewResult; size: number }> {
    let response: Response;
    try {
      response = await doFetch(`${options.apiUrl}/v1/preview/document`, {
        headers: { Authorization: `Preview ${token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch (error) {
      options.logger.warn({ err: error }, "Preview document request failed");
      return { result: { ok: false, reason: "unavailable" }, size: 0 };
    }
    if (response.status === 401 || response.status === 404) {
      await response.body?.cancel();
      return { result: { ok: false, reason: "invalid_token" }, size: 0 };
    }
    if (!response.ok) {
      await response.body?.cancel();
      options.logger.warn({ status: response.status }, "Preview document request refused");
      return { result: { ok: false, reason: "unavailable" }, size: 0 };
    }
    const text = await response.text().catch(() => "");
    const parsed = responseSchema.safeParse(parseJson(text));
    if (!parsed.success) {
      options.logger.warn(
        { issues: parsed.error.issues.slice(0, 5) },
        "Unexpected preview document",
      );
      return { result: { ok: false, reason: "unavailable" }, size: 0 };
    }
    return { result: { ok: true, ...parsed.data } as PreviewResult, size: text.length };
  }

  return {
    preview(token) {
      const cached = cache.get(token);
      if (cached) return cached;
      const loading = load(token);
      const pending = loading.then(({ result }) => result);
      cache.set(token, pending);
      void loading.then(({ size }) => {
        if (cache.get(token) === pending) cache.set(token, pending, size);
      });
      return pending;
    },
  };
}
