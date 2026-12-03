import { setTimeout as sleep } from "node:timers/promises";
import type { DataValue, FieldsDescriptor, MediaRef, SiteLocale } from "@forge/schema";
import { AppError } from "../errors";
import type { Logger } from "../logger";

/** A problem the sandbox found in a section's source, as it reports it. */
export type SandboxDiagnostic = {
  stage: "size" | "syntax" | "imports" | "types" | "css" | "render";
  message: string;
  line?: number;
  column?: number;
  code?: string;
};

export type CompileRequest = {
  slug: string;
  source: string;
  fields: FieldsDescriptor;
  /** The values of the data sources the section reads, for its test render. */
  data?: Record<string, DataValue>;
};

export type CompileResult =
  | {
      ok: true;
      bundle: string;
      css: string;
      propsType: string;
      sampleHtml: string;
      warnings: SandboxDiagnostic[];
    }
  | { ok: false; diagnostics: SandboxDiagnostic[] };

export type RenderMode = "published" | "preview";

export type SandboxRenderContext = {
  locale: SiteLocale;
  mode: RenderMode;
  sectionId: string;
  pages: Record<string, string>;
  media: Record<string, MediaRef>;
  currentPath: string;
  today: string;
  /** Milliseconds since the epoch; midnight of `today` in Norway, so a render depends on the day only. */
  renderedAt: number;
  /** The values of the data sources the section reads, by slug. */
  data?: Record<string, DataValue>;
};

export type RenderItem = {
  bundle: string;
  props: Record<string, unknown>;
  context: SandboxRenderContext;
};

/** One section's render: its final HTML, or the sandbox's refusal (`timeout`, `runtime_error` …). */
export type RenderOutcome =
  | { ok: true; html: string }
  | { ok: false; code: string; message: string };

/**
 * The custom-section sandbox (apps/sandbox). Failures to reach it throw `AppError`s:
 * `sandbox_busy` with `details.retryAfterSeconds`, or `sandbox_unavailable`.
 */
export type SandboxClient = {
  compile(request: CompileRequest): Promise<CompileResult>;
  /** At most 50 items; the outcomes in the same order. `timeoutMs` caps the request and its retry. */
  renderBatch(items: RenderItem[], timeoutMs?: number): Promise<RenderOutcome[]>;
};

export type SandboxSettings = { url: string; token: string };

const COMPILE_TIMEOUT_MS = 30_000;
const RENDER_TIMEOUT_MS = 30_000;
/** A busy answer asking to wait at most this long is retried once. */
const MAX_RETRY_WAIT_SECONDS = 2;

type Answer = { status: number; body: Record<string, unknown> | null };

const unavailable = (message: string) => new AppError("sandbox_unavailable", message);

export function createSandboxClient(
  settings: SandboxSettings,
  options: { logger: Logger; fetch?: typeof fetch },
): SandboxClient {
  const doFetch = options.fetch ?? fetch;

  /** Posts with one deadline for the request and its retry. */
  async function post(path: string, payload: unknown, timeoutMs: number): Promise<Answer> {
    const deadline = performance.now() + timeoutMs;
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await doFetch(`${settings.url}${path}`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${settings.token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(payload),
          // AbortSignal.timeout takes whole milliseconds only.
          signal: AbortSignal.timeout(Math.max(1, Math.ceil(deadline - performance.now()))),
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "TimeoutError")
          throw unavailable("The custom-section sandbox did not answer in time");
        options.logger.warn({ err: error, path }, "Sandbox request failed");
        throw unavailable("The custom-section sandbox cannot be reached");
      }
      const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (response.status === 503 && body?.code === "busy") {
        const header = Number(response.headers.get("retry-after"));
        const retryAfter = Number.isFinite(header) && header > 0 ? header : 1;
        if (
          attempt === 0 &&
          retryAfter <= MAX_RETRY_WAIT_SECONDS &&
          retryAfter * 1000 < deadline - performance.now()
        ) {
          await sleep(retryAfter * 1000);
          continue;
        }
        throw new AppError("sandbox_busy", "The custom-section sandbox is busy", {
          retryAfterSeconds: retryAfter,
        });
      }
      return { status: response.status, body };
    }
  }

  const refused = (path: string, answer: Answer) => {
    options.logger.warn(
      { path, status: answer.status, code: answer.body?.code },
      "Sandbox refused a request",
    );
    return unavailable("The custom-section sandbox refused the request");
  };

  return {
    async compile(request) {
      const answer = await post("/v1/compile", request, COMPILE_TIMEOUT_MS);
      if (answer.status === 200 && answer.body?.ok === true) return answer.body as CompileResult;
      if (answer.status === 422 && Array.isArray(answer.body?.diagnostics))
        return { ok: false, diagnostics: answer.body.diagnostics as SandboxDiagnostic[] };
      throw refused("/v1/compile", answer);
    },
    async renderBatch(items, timeoutMs = RENDER_TIMEOUT_MS) {
      const answer = await post(
        "/v1/render-batch",
        { items },
        Math.min(timeoutMs, RENDER_TIMEOUT_MS),
      );
      const results = answer.body?.results;
      if (answer.status === 200 && Array.isArray(results) && results.length === items.length)
        return results as RenderOutcome[];
      throw refused("/v1/render-batch", answer);
    },
  };
}
