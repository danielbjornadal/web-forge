import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import type { RenderJob, RenderLimits, RenderResult, RenderWorkerInit } from "./types";

const require = createRequire(import.meta.url);

/** How long past its deadline a render may run before its worker is terminated. */
const KILL_GRACE_MS = 50;

export type PoolResult = RenderResult | { ok: false; code: "busy"; message: string };

export type RenderRequest = {
  bundle: string;
  propsJson: string;
  contextJson: string;
  sectionId: string;
  /** A shorter deadline than the pool's, such as the rest of a compile's budget. */
  timeoutMs?: number;
};

export type RenderPool = {
  render(request: RenderRequest): Promise<PoolResult>;
  /**
   * Admits a batch when the queue has room, else answers busy for all. Its
   * requests enter the queue only as far as it has room; the rest wait for
   * room ahead of later requests, so the queue never exceeds its limit.
   */
  renderBatch(requests: RenderRequest[]): Promise<PoolResult[]>;
  /** Renders waiting in the queue. */
  queued(): number;
  /** At least one worker has started. */
  ready(): boolean;
  close(): Promise<void>;
};

export type RenderPoolOptions = {
  prelude: string;
  workers: number;
  maxQueue: number;
  recycleAfter: number;
  limits: RenderLimits;
};

type Slot = { worker: Worker | null; ready: Promise<void> | null; busy: boolean; renders: number };
type Pending = { job: RenderJob; resolve: (result: PoolResult) => void };

const busy: PoolResult = { ok: false, code: "busy", message: "The renderer is busy" };

/** Compiles the QuickJS-ng WebAssembly once; the module is shared with every worker. */
export function quickJsModule(): WebAssembly.Module {
  return new WebAssembly.Module(
    readFileSync(require.resolve("@jitl/quickjs-ng-wasmfile-release-sync/wasm")),
  );
}

/**
 * A pool of render workers with a bounded queue. The timer of a render starts
 * when a ready worker takes it, so queueing and respawns never count against
 * it. A worker that overruns its deadline is terminated and replaced; every
 * worker is replaced after `recycleAfter` renders.
 */
export function createRenderPool(options: RenderPoolOptions): RenderPool {
  const init: RenderWorkerInit = { prelude: options.prelude, wasmModule: quickJsModule() };
  const slots: Slot[] = Array.from({ length: options.workers }, () => ({
    worker: null,
    ready: null,
    busy: false,
    renders: 0,
  }));
  const queue: Pending[] = [];
  /** Requests of admitted batches that wait for room in the queue. */
  const backlog: Pending[] = [];
  let started = false;
  let closed = false;

  function spawn(slot: Slot) {
    const worker = new Worker(new URL("./render-worker.ts", import.meta.url), {
      workerData: init,
      // Runs with Node's own type stripping: the worker imports packages and types only.
      execArgv: [],
      // The worker's own heap holds the prelude source, capped strings and the sanitizer's work on them.
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
    });
    slot.worker = worker;
    slot.renders = 0;
    slot.ready = new Promise((resolve, reject) => {
      worker.once("message", () => {
        started = true;
        resolve();
      });
      worker.once("error", reject);
    });
    // A worker that fails to start is dropped; the next render starts a new one.
    slot.ready.catch(() => retire(slot, false));
  }

  function retire(slot: Slot, respawn = true) {
    const worker = slot.worker;
    slot.worker = null;
    slot.ready = null;
    if (worker) {
      worker.removeAllListeners();
      // An error while it stops, such as running out of memory, must not reach the process.
      worker.on("error", () => {});
      void worker.terminate();
    }
    if (respawn && !closed) spawn(slot);
  }

  async function run(slot: Slot, job: RenderJob): Promise<PoolResult> {
    if (!slot.worker) spawn(slot);
    try {
      await slot.ready;
    } catch (error) {
      return {
        ok: false,
        code: "worker_failed",
        message: `The render worker failed to start: ${(error as Error).message}`,
      };
    }
    const worker = slot.worker;
    if (!worker) return { ok: false, code: "worker_failed", message: "The render worker stopped" };
    return new Promise<PoolResult>((resolve) => {
      let settled = false;
      const settle = (result: PoolResult, replace: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        worker.removeAllListeners("message");
        worker.removeAllListeners("error");
        worker.removeAllListeners("exit");
        slot.renders++;
        if (replace || slot.renders >= options.recycleAfter) retire(slot);
        resolve(result);
      };
      const timer = setTimeout(
        () =>
          settle(
            {
              ok: false,
              code: "timeout",
              message: `The render exceeded ${job.limits.timeoutMs} ms`,
            },
            true,
          ),
        job.limits.timeoutMs + KILL_GRACE_MS,
      );
      worker.on("message", (result: RenderResult) => settle(result, false));
      worker.on("error", (error: Error & { code?: string }) =>
        settle(
          error.code === "ERR_WORKER_OUT_OF_MEMORY"
            ? { ok: false, code: "memory", message: "The render worker ran out of memory" }
            : {
                ok: false,
                code: "worker_failed",
                message: `The render worker failed: ${error.message}`,
              },
          true,
        ),
      );
      worker.on("exit", (code) =>
        settle(
          { ok: false, code: "worker_failed", message: `The render worker exited (${code})` },
          true,
        ),
      );
      worker.postMessage(job);
    });
  }

  /** Moves waiting batch requests into the queue as far as it has room. */
  function admit() {
    while (backlog.length > 0 && queue.length < options.maxQueue) {
      const next = backlog.shift();
      if (next) queue.push(next);
    }
  }

  function pump() {
    admit();
    for (const slot of slots) {
      if (slot.busy) continue;
      const next = queue.shift();
      if (!next) return;
      admit();
      slot.busy = true;
      void run(slot, next.job).then((result) => {
        slot.busy = false;
        next.resolve(result);
        pump();
      });
    }
  }

  function pending(
    { timeoutMs, ...request }: RenderRequest,
    resolve: (result: PoolResult) => void,
  ): Pending {
    const limit = Math.min(timeoutMs ?? options.limits.timeoutMs, options.limits.timeoutMs);
    return { job: { ...request, limits: { ...options.limits, timeoutMs: limit } }, resolve };
  }

  for (const slot of slots) spawn(slot);

  return {
    render(request) {
      // Batch requests waiting for room go first: a backlog counts as a full queue.
      if (closed || backlog.length > 0 || queue.length >= options.maxQueue)
        return Promise.resolve(busy);
      return new Promise((resolve) => {
        queue.push(pending(request, resolve));
        pump();
      });
    },
    renderBatch(requests) {
      if (closed || queue.length >= options.maxQueue)
        return Promise.resolve(requests.map(() => busy));
      const results = requests.map(
        (request) => new Promise<PoolResult>((resolve) => backlog.push(pending(request, resolve))),
      );
      pump();
      return Promise.all(results);
    },
    queued: () => queue.length,
    ready: () => started && !closed,
    async close() {
      closed = true;
      for (const waiting of [...queue.splice(0), ...backlog.splice(0)]) waiting.resolve(busy);
      await Promise.all(slots.map((slot) => slot.worker?.terminate()));
    },
  };
}
