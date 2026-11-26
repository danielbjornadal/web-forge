import { siteDocumentSchema } from "@forge/schema";
import { z } from "zod";
import { TtlCache } from "../cache";
import type { Logger } from "../logger";
import type { DocumentSource, PreviewResult } from "../sources";

/** How long a draft is reused for the same token: long enough for one page and its images. */
const PREVIEW_TTL_MS = 3_000;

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
});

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
  const cache = new TtlCache<Promise<PreviewResult>>(PREVIEW_TTL_MS, 1_000);
  const doFetch = options.fetch ?? fetch;

  async function load(token: string): Promise<PreviewResult> {
    let response: Response;
    try {
      response = await doFetch(`${options.apiUrl}/v1/preview/document`, {
        headers: { Authorization: `Preview ${token}`, Accept: "application/json" },
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch (error) {
      options.logger.warn({ err: error }, "Preview document request failed");
      return { ok: false, reason: "unavailable" };
    }
    if (response.status === 401 || response.status === 404) {
      await response.body?.cancel();
      return { ok: false, reason: "invalid_token" };
    }
    if (!response.ok) {
      await response.body?.cancel();
      options.logger.warn({ status: response.status }, "Preview document request refused");
      return { ok: false, reason: "unavailable" };
    }
    const parsed = responseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) {
      options.logger.warn(
        { issues: parsed.error.issues.slice(0, 5) },
        "Unexpected preview document",
      );
      return { ok: false, reason: "unavailable" };
    }
    return { ok: true, ...parsed.data } as PreviewResult;
  }

  return {
    preview(token) {
      const cached = cache.get(token);
      if (cached) return cached;
      const pending = load(token);
      cache.set(token, pending);
      return pending;
    },
  };
}
