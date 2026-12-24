import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { quickJsModule } from "./pool";
import type {
  ScriptAnswer,
  ScriptLimits,
  ScriptStep,
  ScriptWorkerInit,
  ScriptWorkerReply,
  ScriptWorkerRequest,
} from "./script-types";

/** How long past its computing time a step may run before its worker is terminated. */
const KILL_GRACE_MS = 100;

export type ScriptRunner = {
  /** Runs a script to its first step, or null when every worker is taken. */
  start(source: string): Promise<{ id: string; step: ScriptStep } | null>;
  /** Goes on with the answers to all the calls of the last step, or null when no such script waits. */
  resume(id: string, answers: ScriptAnswer[]): Promise<ScriptStep | null>;
  /** Drops a script that waits. */
  stop(id: string): void;
  /** At least one worker has started. */
  ready(): boolean;
  close(): Promise<void>;
};

type Slot = { worker: Worker; ready: Promise<void>; taken: boolean };

type Session = {
  slot: Slot;
  computeMs: number;
  expires: NodeJS.Timeout;
  /** Ends the step that runs, when one does. */
  settle: ((step: ScriptStep) => void) | null;
};

const failed = (code: "timeout" | "memory" | "worker_failed", message: string): ScriptStep => ({
  state: "failed",
  code,
  message,
});

/**
 * Runs scripts, each in a worker of its own, which a new one replaces when the script ends. A
 * script keeps its worker while it waits for answers, at most until `limits.totalMs` after its
 * start.
 */
export function createScriptRunner(options: {
  workers: number;
  limits: ScriptLimits;
}): ScriptRunner {
  const { limits } = options;
  const init: ScriptWorkerInit = { wasmModule: quickJsModule(), limits };
  const sessions = new Map<string, Session>();
  let started = false;
  let closed = false;

  function spawn(): Slot {
    const worker = new Worker(new URL("./run-worker.ts", import.meta.url), {
      workerData: init,
      // Runs with Node's own type stripping: the worker imports packages and types only.
      execArgv: [],
      // The worker's own heap holds the answers on their way into the engine.
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
    });
    const ready = new Promise<void>((resolve, reject) => {
      worker.once("message", () => {
        started = true;
        resolve();
      });
      worker.once("error", reject);
    });
    // Awaited once a script takes the worker.
    ready.catch(() => {});
    return { worker, ready, taken: false };
  }

  const slots = Array.from({ length: options.workers }, spawn);

  function replace(slot: Slot) {
    slot.worker.removeAllListeners();
    // An error while it stops, such as running out of memory, must not reach the process.
    slot.worker.on("error", () => {});
    void slot.worker.terminate();
    if (!closed) slots[slots.indexOf(slot)] = spawn();
  }

  function end(id: string) {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    clearTimeout(session.expires);
    replace(session.slot);
  }

  /** By name: the worker has listeners of its own, without which it delivers no messages. */
  function unlisten(worker: Worker) {
    for (const event of ["message", "error", "exit"]) worker.removeAllListeners(event);
  }

  function step(id: string, session: Session, request: ScriptWorkerRequest): Promise<ScriptStep> {
    const { worker } = session.slot;
    unlisten(worker);
    return new Promise((resolve) => {
      const settle = (result: ScriptStep) => {
        clearTimeout(kill);
        unlisten(worker);
        session.settle = null;
        // A worker that fails while its script waits ends the script, not the process.
        if (result.state === "paused") worker.on("error", () => end(id));
        else end(id);
        resolve(result);
      };
      session.settle = settle;
      const kill = setTimeout(
        () => settle(failed("timeout", `The script computed for more than ${limits.computeMs} ms`)),
        Math.max(0, limits.computeMs - session.computeMs) + KILL_GRACE_MS,
      );
      worker.on("message", (reply: ScriptWorkerReply) => {
        session.computeMs = reply.computeMs;
        settle(reply.step);
      });
      worker.on("error", (error: Error & { code?: string }) =>
        settle(
          error.code === "ERR_WORKER_OUT_OF_MEMORY"
            ? failed("memory", "The script worker ran out of memory")
            : failed("worker_failed", `The script worker failed: ${error.message}`),
        ),
      );
      worker.on("exit", (code) =>
        settle(failed("worker_failed", `The script worker exited (${code})`)),
      );
      worker.postMessage(request);
    });
  }

  function expire(id: string) {
    const settle = sessions.get(id)?.settle;
    if (settle) settle(failed("timeout", `The script ran for more than ${limits.totalMs} ms`));
    else end(id);
  }

  return {
    async start(source) {
      const slot = closed ? undefined : slots.find((candidate) => !candidate.taken);
      if (!slot) return null;
      slot.taken = true;
      const id = randomUUID();
      try {
        await slot.ready;
      } catch (error) {
        replace(slot);
        const reason = `The script worker failed to start: ${(error as Error).message}`;
        return { id, step: failed("worker_failed", reason) };
      }
      const expires = setTimeout(() => expire(id), limits.totalMs);
      const session: Session = { slot, computeMs: 0, expires, settle: null };
      sessions.set(id, session);
      return { id, step: await step(id, session, { kind: "start", source }) };
    },
    async resume(id, answers) {
      const session = sessions.get(id);
      if (!session || session.settle) return null;
      return step(id, session, { kind: "answers", answers });
    },
    stop(id) {
      const session = sessions.get(id);
      if (session && !session.settle) end(id);
    },
    ready: () => started && !closed,
    async close() {
      closed = true;
      for (const session of sessions.values()) clearTimeout(session.expires);
      sessions.clear();
      await Promise.all(slots.map((slot) => slot.worker.terminate()));
    },
  };
}
