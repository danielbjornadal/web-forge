import { dataValuesSchema, idSchema, mediaRefSchema, siteLocales } from "@forge/schema";
import { z } from "zod";

export const MAX_SOURCE_BYTES = 64 * 1024;
export const MAX_BUNDLE_BYTES = 256 * 1024;
export const MAX_PROPS_BYTES = 1024 * 1024;
export const MAX_BATCH_ITEMS = 50;

export type DiagnosticStage = "size" | "syntax" | "imports" | "types" | "css" | "render";

/** A problem with a section, precise enough for an agent to fix its source. */
export type Diagnostic = {
  stage: DiagnosticStage;
  message: string;
  /** 1-based line and column in the section's source. */
  line?: number;
  column?: number;
  /** `TS2322`, a render error code such as `runtime_error`, … */
  code?: string;
};

export const compileRequestSchema = z.strictObject({
  slug: z.string().min(1).max(64),
  source: z.string(),
  fields: z.unknown(),
  /** The values of the data sources the section reads, by slug, for the test render. */
  data: dataValuesSchema.optional(),
});

/** A script an agent wrote: an async arrow function, see `engine/run-worker.ts`. */
export const scriptRequestSchema = z.strictObject({
  source: z.string().min(1).max(MAX_SOURCE_BYTES),
});

/** The answers to all the calls of a script's last step, each as JSON. */
export const scriptAnswersSchema = z.strictObject({
  answers: z.array(z.strictObject({ id: z.number().int().positive(), answer: z.string() })),
});

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const renderContextSchema = z.strictObject({
  locale: z.enum(siteLocales),
  mode: z.enum(["published", "preview"]),
  sectionId: idSchema,
  /** Page ids to their addresses. */
  pages: z.record(z.string(), z.string().max(2000)),
  media: z.record(z.string(), mediaRefSchema),
  /** The path of the page being rendered; `/` when left out. */
  currentPath: z.string().max(2000).optional(),
  /** Today as an ISO date; today in Norway when left out. */
  today: isoDate.optional(),
  /** Milliseconds since the epoch; the time of the request when left out. */
  renderedAt: z.number().int().nonnegative().optional(),
  /** The site's settings, for sections that read them from the render context. */
  site: z.record(z.string(), z.unknown()).optional(),
  /** The values of the data sources the section reads, by slug, for `useData`. */
  data: dataValuesSchema.optional(),
});

export type RenderContextInput = z.infer<typeof renderContextSchema>;

export const renderRequestSchema = z.strictObject({
  bundle: z
    .string()
    .min(1)
    .max(MAX_BUNDLE_BYTES + 1024),
  props: z.unknown(),
  context: renderContextSchema,
});

export type RenderRequestInput = z.infer<typeof renderRequestSchema>;

export const renderBatchRequestSchema = z.strictObject({
  items: z.array(renderRequestSchema).min(1).max(MAX_BATCH_ITEMS),
});

export type RenderErrorBody = {
  ok: false;
  code:
    | "timeout"
    | "memory"
    | "output_too_large"
    | "runtime_error"
    | "worker_failed"
    | "invalid_props";
  message: string;
};

export type RenderOutcome = { ok: true; html: string } | RenderErrorBody;
