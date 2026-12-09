import { createHash } from "node:crypto";
import {
  type CustomSectionDef,
  collectReferences,
  type DataValue,
  type FieldDef,
  type Fields,
  fieldsSchema,
  type Issue,
  type IssuePath,
  MAX_RENDERED_TOTAL_LENGTH,
  type MediaRef,
  type SiteDocument,
} from "@forge/schema";
import { AppError } from "../errors";
import type {
  RenderItem,
  RenderMode,
  RenderOutcome,
  SandboxClient,
  SandboxRenderContext,
} from "./sandbox";

/** Renders by bundle, props and context; repeated previews of an unchanged draft reuse them. */
export type RenderCache = {
  get(key: string): RenderOutcome | undefined;
  set(key: string, outcome: RenderOutcome): void;
};

/** A least-recently-used cache of render outcomes, bounded by the size of their text. */
export function createRenderCache(maxBytes = 64 * 1024 * 1024): RenderCache {
  const entries = new Map<string, { outcome: RenderOutcome; size: number }>();
  let total = 0;
  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      entries.delete(key);
      entries.set(key, entry);
      return entry.outcome;
    },
    set(key, outcome) {
      const size = key.length + (outcome.ok ? outcome.html.length : outcome.message.length);
      if (size > maxBytes) return;
      const existing = entries.get(key);
      if (existing) {
        total -= existing.size;
        entries.delete(key);
      }
      entries.set(key, { outcome, size });
      total += size;
      for (const [oldest, entry] of entries) {
        if (total <= maxBytes) break;
        entries.delete(oldest);
        total -= entry.size;
      }
    },
  };
}

/** How long a preview may spend rendering, so the API answers within the renderer's preview timeout. */
export const PREVIEW_RENDER_BUDGET_MS = 8000;

/** What rendering custom sections needs: the sandbox (null without `SANDBOX_TOKEN`) and the cache. */
export type CustomSectionRuntime = {
  sandbox: SandboxClient | null;
  cache: RenderCache;
  /** The render time of one preview; `PREVIEW_RENDER_BUDGET_MS` when absent. */
  previewBudgetMs?: number;
};

/** The compiled bundle of each custom section type the draft uses, by slug; null when it has none. */
export type CustomSectionBundles = Map<string, string | null>;

const BATCH_SIZE = 50;
/** The sandbox takes batches of at most 32 MB; a batch is cut before its JSON passes this. */
const BATCH_BYTES = 24 * 1024 * 1024;
/** The most JSON of data-source values one section's render may carry. */
export const MAX_RENDER_DATA_LENGTH = 4 * 1024 * 1024;
/** Room for the item's own keys around its bundle, props, context and data in a batch. */
const ITEM_OVERHEAD = 1024;

function hasDataRef(fields: Fields): boolean {
  const visit = (def: FieldDef): boolean =>
    def.kind === "dataRef" ||
    (def.kind === "list" && visit(def.of)) ||
    (def.kind === "group" && hasDataRef(def.fields));
  return Object.values(fields).some(visit);
}

/** Whether a custom section type reads data sources: it declares some, or has a `dataRef` field. */
export function readsData(def: Pick<CustomSectionDef, "fields" | "dataSources">): boolean {
  return (def.dataSources?.length ?? 0) > 0 || hasDataRef(def.fields);
}

/** Cuts the renders into batches of at most `BATCH_SIZE` items and about `BATCH_BYTES` of JSON. */
function batches<T extends { size: number }>(instances: T[]): T[][] {
  const result: T[][] = [];
  let current: T[] = [];
  let bytes = 0;
  for (const instance of instances) {
    const { size } = instance;
    if (current.length > 0 && (current.length >= BATCH_SIZE || bytes + size > BATCH_BYTES)) {
      result.push(current);
      current = [];
      bytes = 0;
    }
    current.push(instance);
    bytes += size;
  }
  if (current.length > 0) result.push(current);
  return result;
}

/** Today in Norway as an ISO date. */
export function osloDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Oslo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

const osloOffset = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Oslo",
  timeZoneName: "longOffset",
});

/** Midnight at the start of an ISO date in Norway, in milliseconds since the epoch. */
export function osloMidnight(date: string): number {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const utcMidnight = Date.UTC(year, month - 1, day);
  // Norway changes its offset at 01:00 UTC, so the offset at 00:00 UTC is the one at local midnight.
  const name =
    osloOffset.formatToParts(utcMidnight).find((p) => p.type === "timeZoneName")?.value ?? "";
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  const minutes = match
    ? (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]))
    : 0;
  return utcMidnight - minutes * 60_000;
}

/** Refusals that say nothing lasting about the section: rendering it again may succeed. */
const uncachedCodes = new Set(["timeout", "worker_failed"]);

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** `size`: about the length of the item's JSON, from lengths taken once per bundle and data source. */
type Instance = { path: IssuePath; sectionId: string; key: string; item: RenderItem; size: number };

function renderIssue(path: IssuePath, reason: string, message: string): Issue {
  return { path, code: "custom_render_failed", reason, message };
}

/**
 * Renders every `custom:<slug>` section of the document's pages with the sandbox and
 * puts the HTML in `document.rendered` by section id. A section whose type is unknown
 * or whose props do not parse is left out, as validation reports it. Every section
 * that cannot be rendered is an issue `custom_render_failed` at the section's path,
 * with the sandbox's code as `reason`; with `budgetMs`, sections not rendered within
 * it have the reason `timeout`. HTML beyond `MAX_RENDERED_TOTAL_LENGTH` in total is
 * left out with an issue `document_too_large`, so the document stays valid.
 *
 * A section's context carries the values in `document.data` of the data sources its type
 * declares and its props bind. With `slugs`, only sections of those types are rendered.
 */
export async function renderCustomSections(
  runtime: CustomSectionRuntime,
  document: SiteDocument,
  bundles: CustomSectionBundles,
  options: { mode: RenderMode; today: string; budgetMs?: number; slugs?: ReadonlySet<string> },
): Promise<{ document: SiteDocument; issues: Issue[] }> {
  const renderedAt = osloMidnight(options.today);
  const defs = new Map(document.customSections.map((def) => [def.slug, def]));
  const media = new Map(document.media.map((ref) => [ref.id, ref]));
  const pagePaths = new Map(document.pages.map((page) => [page.id, page.path]));
  const bundleDigests = new Map<string, { hash: string; length: number }>();
  const dataDigests = new Map<string, { hash: string; length: number }>();
  const digestOf = <K>(memo: Map<K, { hash: string; length: number }>, key: K, value: unknown) => {
    let digest = memo.get(key);
    if (!digest) {
      const json = JSON.stringify(value);
      digest = { hash: sha256(json), length: json.length };
      memo.set(key, digest);
    }
    return digest;
  };
  const issues: Issue[] = [];
  const instances: Instance[] = [];

  document.pages.forEach((page, pageIndex) => {
    page.sections.forEach((section, sectionIndex) => {
      if (!section.type.startsWith("custom:")) return;
      const slug = section.type.slice("custom:".length);
      if (options.slugs && !options.slugs.has(slug)) return;
      const def = defs.get(slug);
      if (!def) return;
      const parsed = fieldsSchema(def.fields).safeParse(section.props);
      if (!parsed.success) return;
      const path: IssuePath = ["pages", pageIndex, "sections", sectionIndex];
      const bundle = bundles.get(slug);
      if (!bundle) {
        issues.push(
          renderIssue(
            path,
            "not_compiled",
            `The custom section ${slug} has no compiled code; save it again`,
          ),
        );
        return;
      }
      const props = parsed.data as Record<string, unknown>;
      const context: SandboxRenderContext = {
        locale: document.site.locale,
        mode: options.mode,
        sectionId: section.id,
        pages: {},
        media: {},
        currentPath: page.path,
        today: options.today,
        renderedAt,
      };
      const sources = new Set(def.dataSources ?? []);
      for (const reference of collectReferences(def.fields, props)) {
        if (reference.kind === "dataSource") sources.add(reference.id);
        else if (reference.kind === "page") {
          const target = pagePaths.get(reference.id);
          if (target !== undefined) context.pages[reference.id] = target;
        } else if (reference.kind === "media") {
          const ref: MediaRef | undefined = media.get(reference.id);
          if (ref) context.media[reference.id] = ref;
        }
      }
      const data: Record<string, DataValue> = {};
      const dataHashes: Record<string, string> = {};
      let dataLength = 0;
      for (const source of sources)
        if (document.data && Object.hasOwn(document.data, source)) {
          data[source] = document.data[source] as DataValue;
          const digest = digestOf(dataDigests, source, data[source]);
          dataHashes[source] = digest.hash;
          dataLength += digest.length + source.length;
        }
      if (dataLength > MAX_RENDER_DATA_LENGTH) {
        issues.push(
          renderIssue(
            path,
            "data_too_large",
            `The data sources of the custom section ${slug} hold more than ${MAX_RENDER_DATA_LENGTH} characters of JSON`,
          ),
        );
        return;
      }
      const ownJson = JSON.stringify([props, context]);
      if (sources.size > 0) context.data = data;
      const bundleDigest = digestOf(bundleDigests, slug, bundle);
      instances.push({
        path,
        sectionId: section.id,
        key: `${bundleDigest.hash}:${sha256(JSON.stringify([ownJson, dataHashes]))}`,
        item: { bundle, props, context },
        size: bundleDigest.length + ownJson.length + dataLength + ITEM_OVERHEAD,
      });
    });
  });

  if (instances.length === 0) return { document, issues };
  const sandbox = runtime.sandbox;
  if (!sandbox) {
    for (const instance of instances)
      issues.push(
        renderIssue(
          instance.path,
          "sandbox_not_configured",
          "Custom sections cannot be rendered: the API has no sandbox configured (SANDBOX_TOKEN)",
        ),
      );
    return { document, issues };
  }

  const outcomes = new Map<Instance, RenderOutcome>();
  const missing: Instance[] = [];
  for (const instance of instances) {
    const cached = runtime.cache.get(instance.key);
    if (cached) outcomes.set(instance, cached);
    else missing.push(instance);
  }
  const deadline =
    options.budgetMs === undefined ? undefined : performance.now() + options.budgetMs;
  const outOfTime = (chunk: Instance[]) => {
    for (const instance of chunk)
      issues.push(
        renderIssue(instance.path, "timeout", "The custom section did not render in time"),
      );
  };
  const chunks = batches(missing);
  for (const [index, chunk] of chunks.entries()) {
    const remaining = deadline === undefined ? undefined : deadline - performance.now();
    if (remaining !== undefined && remaining <= 0) {
      outOfTime(chunks.slice(index).flat());
      break;
    }
    try {
      const results = await withinTime(
        sandbox.renderBatch(
          chunk.map((instance) => instance.item),
          remaining,
        ),
        remaining,
      );
      if (results === timedOut) {
        outOfTime(chunks.slice(index).flat());
        break;
      }
      chunk.forEach((instance, index) => {
        const outcome = results[index] as RenderOutcome;
        outcomes.set(instance, outcome);
        if (outcome.ok || !uncachedCodes.has(outcome.code))
          runtime.cache.set(instance.key, outcome);
      });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      const late = deadline !== undefined && performance.now() >= deadline;
      for (const instance of chunk)
        issues.push(renderIssue(instance.path, late ? "timeout" : error.code, error.message));
    }
  }

  const rendered: Record<string, string> = {};
  let total = 0;
  for (const instance of instances) {
    const outcome = outcomes.get(instance);
    if (!outcome) continue;
    if (!outcome.ok)
      issues.push(
        renderIssue(
          instance.path,
          outcome.code,
          `The custom section failed to render: ${outcome.message}`,
        ),
      );
    else if (total + outcome.html.length > MAX_RENDERED_TOTAL_LENGTH)
      issues.push({
        path: instance.path,
        code: "document_too_large",
        message: `The custom sections' HTML exceeds ${MAX_RENDERED_TOTAL_LENGTH} characters in total; this section is left out`,
      });
    else {
      rendered[instance.sectionId] = outcome.html;
      total += outcome.html.length;
    }
  }
  return { document: { ...document, rendered }, issues };
}

const timedOut = Symbol("timedOut");

/** The promise's value, or `timedOut` when it takes longer than `ms`; without `ms`, the value. */
async function withinTime<T>(promise: Promise<T>, ms: number | undefined) {
  if (ms === undefined) return promise;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<typeof timedOut>((resolve) => {
    timer = setTimeout(() => resolve(timedOut), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
