/*
 * A script worker: runs one agent-written script in QuickJS-ng and is then replaced.
 *
 * The script is an async function that calls `forge.<name>(input)`. A call leaves the engine as
 * two strings, a name and JSON, and its promise waits: the worker answers the host with the
 * calls made so far and keeps the engine as it is until their answers come. That one function
 * is all the engine can reach, and it does nothing by itself: the API decides about each call.
 *
 * - CPU: the interrupt handler stops the script once its steps have used `computeMs`. Long
 *   built-in operations it cannot interrupt are stopped by the host, which terminates the worker.
 * - Memory: the QuickJS memory limit, backed by the WebAssembly.Memory maximum.
 * - Calls, the result and error text are measured inside the engine before they are copied out.
 *
 * This file imports packages and type-only modules only, so it runs with Node's own type
 * stripping as well as under tsx.
 */
import { createRequire } from "node:module";
import { parentPort, workerData } from "node:worker_threads";
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSContext,
  type QuickJSDeferredPromise,
  type QuickJSHandle,
  type QuickJSSyncVariant,
  shouldInterruptAfterDeadline,
} from "quickjs-emscripten-core";
import type {
  ScriptAnswer,
  ScriptCall,
  ScriptStep,
  ScriptWorkerInit,
  ScriptWorkerReply,
  ScriptWorkerRequest,
} from "./script-types";

const require = createRequire(import.meta.url);
const variant: QuickJSSyncVariant = require("@jitl/quickjs-ng-wasmfile-release-sync").default;

const WASM_PAGE = 64 * 1024;
/** The module's declared minimum (16 MiB). */
const WASM_INITIAL_PAGES = 256;
/** QuickJS itself and the C stack, on top of the script's limit. */
const WASM_HEADROOM_MB = 32;
const STACK_BYTES = 1024 * 1024;
const NAME_CHARS = 100;
const INPUT_CHARS = 256 * 1024;
/** The most calls that may wait for an answer at the same time. */
const MAX_WAITING_CALLS = 100;
const ERROR_TEXT_CHARS = 1000;
const ERROR_TEXT_BUDGET_MS = 20;

/** Evaluated before the script: gives it `forge` and takes the script's function and errors. */
const BOOT = `((call) => {
  const { parse, stringify } = JSON;
  const invoke = async (name, input = {}) => {
    const answer = parse(await call(name, stringify(input) ?? "null"));
    if (answer.ok) return answer.value;
    const { code, message, details } = answer.error;
    throw Object.assign(new Error(message), { code, details });
  };
  globalThis.forge = new Proxy(Object.freeze({}), {
    get: (_, name) =>
      typeof name === "string" && name !== "then" ? (input) => invoke(name, input) : undefined,
  });
  const silent = () => {};
  globalThis.console = { log: silent, info: silent, warn: silent, error: silent, debug: silent };
  return {
    run: async (script) => {
      if (typeof script !== "function")
        throw new TypeError("The script has to be an async arrow function: async () => { … }");
      return stringify(await script()) ?? "null";
    },
    describe: (error, max) => {
      if (!(error instanceof Error)) return String(error).slice(0, max);
      // Only a syntax error's line is right: after an await, the stack names an earlier one.
      const line =
        error instanceof SyntaxError && /script\\.js:(\\d+)/.exec(String(error.stack))?.[1];
      const text = String(error.code ?? error.name) + ": " + String(error.message);
      return text.slice(0, max - 20) + (line ? " (line " + line + ")" : "");
    },
  };
})`;

type Failure = Extract<ScriptStep, { state: "failed" }>;

const failure = (code: Failure["code"], message: string): Failure => ({
  state: "failed",
  code,
  message,
});

/** The string a handle holds when it has at most `max` characters, checked before it is copied out. */
function boundedString(ctx: QuickJSContext, handle: QuickJSHandle, max: number): string | null {
  if (ctx.typeof(handle) !== "string") return null;
  const length = ctx.getProp(handle, "length");
  try {
    return ctx.getNumber(length) <= max ? ctx.getString(handle) : null;
  } finally {
    length.dispose();
  }
}

/** A script in its engine, from its source to its last step. */
async function createScript({ wasmModule, limits }: ScriptWorkerInit) {
  const memory = new WebAssembly.Memory({
    initial: WASM_INITIAL_PAGES,
    maximum: Math.ceil(((limits.memoryMb + WASM_HEADROOM_MB) * 1024 * 1024) / WASM_PAGE),
  });
  const engine = await newQuickJSWASMModuleFromVariant(
    newVariant(variant, { wasmModule, wasmMemory: memory }),
  );
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(limits.memoryMb * 1024 * 1024);
  runtime.setMaxStackSize(STACK_BYTES);
  const ctx = runtime.newContext();

  let computeMs = 0;
  /** Whether the engine was interrupted because the computing time was used up. */
  let expired = false;
  let calls = 0;
  /** Calls made since the last step. */
  let made: ScriptCall[] = [];
  const waiting = new Map<number, QuickJSDeferredPromise>();
  /** The promise of the script's result. */
  let main: QuickJSHandle | null = null;

  const boot = ctx.unwrapResult(ctx.evalCode(BOOT, "boot.js"));
  const callHandle = ctx.newFunction("call", (nameHandle, inputHandle) => {
    if (waiting.size >= MAX_WAITING_CALLS)
      return {
        error: ctx.newError(`At most ${MAX_WAITING_CALLS} calls may wait at the same time`),
      };
    const name = boundedString(ctx, nameHandle, NAME_CHARS);
    const input = boundedString(ctx, inputHandle, INPUT_CHARS);
    if (name === null || input === null)
      return { error: ctx.newError(`A call's input is at most ${INPUT_CHARS} characters of JSON`) };
    const id = ++calls;
    const promise = ctx.newPromise();
    waiting.set(id, promise);
    made.push({ id, name, input });
    return promise.handle;
  });
  const api = ctx.unwrapResult(ctx.callFunction(boot, ctx.undefined, callHandle));
  const run = ctx.getProp(api, "run");
  const describe = ctx.getProp(api, "describe");

  /** Runs engine code on the script's computing time. */
  function compute<T>(work: () => T): T {
    const started = performance.now();
    const left = Math.max(0, limits.computeMs - computeMs);
    const isOver = shouldInterruptAfterDeadline(Date.now() + left);
    runtime.setInterruptHandler((of) => {
      expired ||= Boolean(isOver(of));
      return expired;
    });
    try {
      return work();
    } finally {
      computeMs += performance.now() - started;
      // Its deadline passes while the script waits, which is not computing.
      runtime.removeInterruptHandler();
    }
  }

  function failed(error: QuickJSHandle): Failure {
    if (expired) {
      error.dispose();
      return failure("timeout", `The script computed for more than ${limits.computeMs} ms`);
    }
    runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + ERROR_TEXT_BUDGET_MS));
    const max = ctx.newNumber(ERROR_TEXT_CHARS);
    const described = ctx.callFunction(describe, ctx.undefined, error, max);
    max.dispose();
    error.dispose();
    if (described.error) {
      described.error.dispose();
      return failure("runtime_error", "The script failed with an error that cannot be shown");
    }
    const text = boundedString(ctx, described.value, ERROR_TEXT_CHARS) ?? "The script failed";
    described.value.dispose();
    if (text.startsWith("InternalError: out of memory"))
      return failure("memory", `The script needed more than ${limits.memoryMb} MB`);
    return failure("runtime_error", text);
  }

  /** Runs the script until it waits, ends or fails. */
  function advance(): ScriptStep {
    if (!main) return failure("runtime_error", "The script has not started");
    const jobs = compute(() => runtime.executePendingJobs());
    if (jobs.error) return failed(jobs.error);
    const state = ctx.getPromiseState(main);
    if (state.type === "rejected") return failed(state.error);
    // Calls the script did not wait for are made too, before it ends.
    if (made.length > 0) {
      const step: ScriptStep = { state: "paused", calls: made };
      made = [];
      return step;
    }
    if (state.type === "pending")
      return failure(
        "stuck",
        "The script waits for a promise that is never settled; only the functions of forge can be waited for",
      );
    const result = boundedString(ctx, state.value, limits.maxResultChars);
    return result === null
      ? failure(
          "result_too_large",
          `The result is longer than ${limits.maxResultChars} characters as JSON`,
        )
      : { state: "finished", result };
  }

  return {
    computeMs: () => computeMs,
    start(source: string): ScriptStep {
      // An expression, so that its value is the function; a statement's semicolon is left out.
      const code = `(${source.trim().replace(/;+$/, "")}\n)`;
      const script = compute(() => ctx.evalCode(code, "script.js"));
      if (script.error) return failed(script.error);
      const started = compute(() => ctx.callFunction(run, ctx.undefined, script.value));
      script.value.dispose();
      if (started.error) return failed(started.error);
      main = started.value;
      return advance();
    },
    resume(answers: ScriptAnswer[]): ScriptStep {
      for (const { id, answer } of answers) {
        const promise = waiting.get(id);
        if (!promise) continue;
        waiting.delete(id);
        const text = ctx.newString(answer);
        promise.resolve(text);
        text.dispose();
        promise.dispose();
      }
      return advance();
    },
  };
}

const port = parentPort;
if (port) {
  const init = workerData as ScriptWorkerInit;
  const script = await createScript(init);
  port.on("message", (request: ScriptWorkerRequest) => {
    let step: ScriptStep;
    try {
      step =
        request.kind === "start" ? script.start(request.source) : script.resume(request.answers);
    } catch (error) {
      // The WebAssembly instance itself failed, such as aborting when its memory ran out.
      const message = String((error as Error)?.message ?? error).slice(0, ERROR_TEXT_CHARS);
      step = /memory|OOM/i.test(message)
        ? failure("memory", `The script needed more than ${init.limits.memoryMb} MB`)
        : failure("runtime_error", message);
    }
    port.postMessage({ step, computeMs: script.computeMs() } satisfies ScriptWorkerReply);
  });
  port.postMessage({ ready: true });
}
