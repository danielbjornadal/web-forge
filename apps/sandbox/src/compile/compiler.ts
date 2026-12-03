import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { type DataValue, type Fields, parseFieldsDescriptor } from "@forge/schema";
import type { Logger } from "pino";
import {
  type Diagnostic,
  type DiagnosticStage,
  MAX_BUNDLE_BYTES,
  MAX_SOURCE_BYTES,
} from "../contract";
import type { RenderPool } from "../engine/pool";
import { engineContext, sectionHtml } from "../render";
import { bundleSection } from "./bundle";
import type {
  CompileWorkerInit,
  CompileWorkerMessage,
  CompileWorkerRequest,
  StaticResult,
} from "./protocol";
import { sampleData, sampleMedia, samplePages, sampleProps } from "./sample-props";

export type CompileRequest = {
  slug: string;
  source: string;
  fields: unknown;
  data?: Record<string, DataValue> | undefined;
};

export type CompileResponse =
  | {
      ok: true;
      bundle: string;
      css: string;
      propsType: string;
      sampleHtml: string;
      warnings: Diagnostic[];
    }
  | { ok: false; diagnostics: Diagnostic[] };

export type CompileOutcome =
  | CompileResponse
  | { ok: false; code: "busy"; message: string }
  | { ok: false; code: "invalid_fields"; message: string; issues: unknown };

export type Compiler = {
  compile(request: CompileRequest): Promise<CompileOutcome>;
  ready(): boolean;
  close(): Promise<void>;
};

export type CompilerOptions = {
  siteStylesheet: string;
  pool: RenderPool;
  timeoutMs: number;
  maxQueue: number;
  logger: Logger;
};

type Job = {
  request: CompileWorkerRequest;
  deadline: number;
  resolve: (result: StaticResult) => void;
};

const busy = { ok: false, code: "busy", message: "The compiler is busy" } as const;

const RESTART_DELAY_MS = 1000;

const TIMED_OUT = Symbol("timed out");

/** The promise's value, or TIMED_OUT when the deadline passes first; the work itself goes on. */
async function beforeDeadline<T>(
  promise: Promise<T>,
  deadline: number,
): Promise<T | typeof TIMED_OUT> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), Math.max(deadline - Date.now(), 0));
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Compiles custom sections. The static stages run in one worker thread, one
 * compile at a time, terminated and replaced when a compile overruns its
 * deadline; bundling and the test render run here and in the render pool.
 */
export function createCompiler(options: CompilerOptions): Compiler {
  let declarations: Record<string, string> | undefined;
  let worker: Worker | null = null;
  let emitter: Worker | null = null;
  let ready = false;
  let closed = false;
  let running: (Job & { stage: DiagnosticStage; timer: NodeJS.Timeout }) | null = null;
  const queue: Job[] = [];

  const startWorker = (init: CompileWorkerInit) =>
    new Worker(new URL("./compile-worker.ts", import.meta.url), {
      workerData: init,
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });

  /** Emits the kit's declarations in a worker of their own, then starts the compile worker. */
  function emit() {
    const started = Date.now();
    const current = startWorker({ task: "emit" });
    emitter = current;
    const stop = () => {
      current.removeAllListeners();
      void current.terminate();
      emitter = null;
    };
    const retry = (reason: string) => {
      options.logger.error({ reason }, "Emitting the kit's declarations failed");
      stop();
      if (!closed) setTimeout(() => !closed && emit(), RESTART_DELAY_MS).unref();
    };
    current.on("message", (message: CompileWorkerMessage) => {
      if (message.type !== "declarations") return;
      declarations = message.declarations;
      options.logger.info({ ms: Date.now() - started }, "Kit declarations emitted");
      stop();
      if (!closed) spawn();
    });
    current.on("error", (error) => retry(error.message));
    current.on("exit", (code) => retry(`exit code ${code}`));
  }

  function spawn() {
    if (!declarations) return emit();
    const started = Date.now();
    const next = startWorker({
      task: "compile",
      siteStylesheet: options.siteStylesheet,
      declarations,
    });
    worker = next;
    ready = false;
    next.on("message", (message: CompileWorkerMessage) => {
      if (message.type === "ready") {
        ready = true;
        options.logger.info({ ms: Date.now() - started }, "Compiler ready");
        pump();
      } else if (message.type !== "declarations" && running && message.id === running.request.id) {
        if (message.type === "stage") running.stage = message.stage;
        else finish(message.result, false);
      }
    });
    const died = (reason: string) => {
      if (worker !== next || closed) return;
      // A worker that fails before it is ready is retried after a pause, not in a loop.
      if (!running) return replace(ready ? 0 : RESTART_DELAY_MS);
      finish(
        {
          ok: false,
          diagnostics: [{ stage: running.stage, message: `The compiler stopped: ${reason}` }],
        },
        true,
      );
    };
    next.on("error", (error: Error & { code?: string }) => {
      options.logger.error({ err: error }, "Compile worker failed");
      died(
        error.code === "ERR_WORKER_OUT_OF_MEMORY"
          ? "checking the section needed more memory than allowed; simplify its types"
          : error.message,
      );
    });
    next.on("exit", (code) => died(`exit code ${code}`));
  }

  function replace(delayMs = 0) {
    const old = worker;
    worker = null;
    ready = false;
    if (old) {
      old.removeAllListeners();
      void old.terminate();
    }
    if (closed) return;
    if (delayMs > 0) setTimeout(() => !closed && !worker && spawn(), delayMs).unref();
    else spawn();
  }

  function finish(result: StaticResult, restart: boolean) {
    const job = running;
    if (!job) return;
    clearTimeout(job.timer);
    running = null;
    job.resolve(result);
    if (restart) replace();
    else pump();
  }

  const timedOutResult = (stage: DiagnosticStage) =>
    ({
      ok: false,
      diagnostics: [{ stage, message: `Compiling took longer than ${options.timeoutMs} ms` }],
    }) satisfies StaticResult;

  function pump() {
    while (!running && ready && worker) {
      const job = queue.shift();
      if (!job) return;
      const remaining = job.deadline - Date.now();
      if (remaining <= 0) {
        job.resolve(timedOutResult("types"));
        continue;
      }
      const timer = setTimeout(() => {
        if (running) finish(timedOutResult(running.stage), true);
      }, remaining);
      running = { ...job, stage: "types", timer };
      worker.postMessage(job.request);
    }
  }

  function runStatic(source: string, fields: Fields, deadline: number) {
    return new Promise<StaticResult | typeof busy>((resolve) => {
      if (closed || queue.length >= options.maxQueue) return resolve(busy);
      queue.push({ request: { id: randomUUID(), source, fields }, deadline, resolve });
      pump();
    });
  }

  spawn();

  return {
    async compile(request) {
      const deadline = Date.now() + options.timeoutMs;
      let fields: Fields;
      try {
        fields = parseFieldsDescriptor(request.fields);
      } catch (error) {
        return {
          ok: false,
          code: "invalid_fields",
          message: "fields is not a valid field list",
          issues: (error as { issues?: unknown }).issues,
        };
      }
      const sourceBytes = Buffer.byteLength(request.source, "utf8");
      if (sourceBytes > MAX_SOURCE_BYTES)
        return {
          ok: false,
          diagnostics: [
            {
              stage: "size",
              message: `The source is ${sourceBytes} bytes; at most ${MAX_SOURCE_BYTES} are allowed`,
            },
          ],
        };

      const statics = await runStatic(request.source, fields, deadline);
      if (!statics.ok) return statics;

      const bundled = await beforeDeadline(bundleSection(request.source), deadline);
      if (bundled === TIMED_OUT) return timedOutResult("syntax");
      if (!bundled.ok) return bundled;
      const bundleBytes = Buffer.byteLength(bundled.bundle, "utf8");
      if (bundleBytes > MAX_BUNDLE_BYTES)
        return {
          ok: false,
          diagnostics: [
            {
              stage: "size",
              message: `The bundle is ${bundleBytes} bytes; at most ${MAX_BUNDLE_BYTES} are allowed`,
            },
          ],
        };

      const sectionId = `custom-${request.slug}`;
      const now = new Date();
      const sample = sampleData(request.data ?? {}, now);
      const context = engineContext(
        {
          locale: "nb-NO",
          mode: "preview",
          sectionId,
          pages: samplePages,
          media: sampleMedia,
          data: sample.data,
        },
        now,
      );
      const left = deadline - Date.now();
      if (left <= 0) return timedOutResult("render");
      const rendered = await beforeDeadline(
        options.pool.render({
          bundle: bundled.bundle,
          propsJson: JSON.stringify(sampleProps(fields, sample.ref)),
          contextJson: JSON.stringify(context),
          timeoutMs: left,
        }),
        deadline,
      );
      if (rendered === TIMED_OUT) return timedOutResult("render");
      if (!rendered.ok) {
        if (rendered.code === "busy") return busy;
        return {
          ok: false,
          diagnostics: [
            {
              stage: "render",
              code: rendered.code,
              message: `The test render with sample props failed: ${rendered.message}`,
            },
          ],
        };
      }

      const sanitized = sectionHtml(rendered.html, sectionId, "preview");
      const warnings: Diagnostic[] = [...bundled.warnings];
      if (sanitized.removed.length > 0)
        warnings.push({
          stage: "render",
          message: `The sanitizer removed markup that sections may not use: ${sanitized.removed.join(", ")}`,
        });
      return {
        ok: true,
        bundle: bundled.bundle,
        css: statics.css,
        propsType: statics.propsType,
        sampleHtml: sanitized.html,
        warnings,
      };
    },
    ready: () => ready && !closed,
    async close() {
      closed = true;
      const stopped: StaticResult = {
        ok: false,
        diagnostics: [{ stage: "types", message: "The compiler stopped" }],
      };
      for (const job of queue.splice(0)) job.resolve(stopped);
      if (running) {
        clearTimeout(running.timer);
        running.resolve(stopped);
        running = null;
      }
      await Promise.all([worker?.terminate(), emitter?.terminate()]);
    },
  };
}
