/*
 * A render worker. Every render gets a brand-new WebAssembly instance whose
 * linear memory has a fixed maximum, a fresh QuickJS-ng runtime and context,
 * the prelude, the section bundle, the props and the context; nothing survives
 * the render.
 *
 * - CPU: the QuickJS interrupt handler stops the render at its deadline. Long
 *   built-in operations it cannot interrupt are stopped by the host, which
 *   terminates the worker.
 * - Memory: the QuickJS memory limit, backed by the WebAssembly.Memory maximum,
 *   which the engine cannot grow past.
 * - Output and error text are capped inside the engine before they are copied
 *   into this worker's heap, and the output's elements before it is sanitized.
 * - The output is sanitized here, outside the engine: the host's deadline covers it
 *   and slow markup never holds the main thread.
 * - No host function is exposed to the engine and promise jobs never run.
 *
 * This file imports packages and type-only modules only, so it runs with
 * Node's own type stripping as well as under tsx.
 */
import { createRequire } from "node:module";
import { parentPort, workerData } from "node:worker_threads";
import { sanitizeSectionHtmlWithReport } from "@forge/sanitize";
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSSyncVariant,
  shouldInterruptAfterDeadline,
} from "quickjs-emscripten-core";
import type { RenderJob, RenderResult, RenderWorkerInit } from "./types";

const require = createRequire(import.meta.url);
const variant: QuickJSSyncVariant = require("@jitl/quickjs-ng-wasmfile-release-sync").default;

const WASM_PAGE = 64 * 1024;
/** The module's declared minimum (16 MiB). */
const WASM_INITIAL_PAGES = 256;
/** QuickJS itself, the prelude's bytecode and the C stack, on top of the render's limit. */
const WASM_HEADROOM_MB = 32;
const STACK_BYTES = 1024 * 1024;
const ERROR_TEXT_CHARS = 500;
const ERROR_TEXT_BUDGET_MS = 20;
/**
 * The most start tags an output may have: the cost of sanitizing grows with the number of
 * tags times their nesting depth.
 */
export const MAX_START_TAGS = 10_000;

/** The number of `<` followed by a letter: every start tag, and rendered markup escapes text. */
function startTags(html: string): number {
  let count = 0;
  for (let i = 0; i < html.length - 1; i++) {
    if (html.charCodeAt(i) !== 60) continue;
    const next = html.charCodeAt(i + 1) | 0x20;
    if (next >= 97 && next <= 122) count++;
  }
  return count;
}

/** The string a handle holds when it is one of at most `max` characters, checked before it is copied out. */
function shortString(ctx: QuickJSContext, handle: QuickJSHandle, max: number): string | null {
  if (ctx.typeof(handle) !== "string") return null;
  const length = ctx.getProp(handle, "length");
  try {
    return ctx.typeof(length) === "number" && ctx.getNumber(length) <= max
      ? ctx.getString(handle)
      : null;
  } finally {
    length.dispose();
  }
}

async function render(init: RenderWorkerInit, job: RenderJob): Promise<RenderResult> {
  const { limits } = job;
  const deadline = Date.now() + limits.timeoutMs;
  const memory = new WebAssembly.Memory({
    initial: WASM_INITIAL_PAGES,
    maximum: Math.ceil(((limits.memoryMb + WASM_HEADROOM_MB) * 1024 * 1024) / WASM_PAGE),
  });
  const engine = await newQuickJSWASMModuleFromVariant(
    newVariant(variant, { wasmModule: init.wasmModule, wasmMemory: memory }),
  );
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(limits.memoryMb * 1024 * 1024);
  runtime.setMaxStackSize(STACK_BYTES);
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(deadline));
  const ctx = runtime.newContext();
  const handles: QuickJSHandle[] = [];
  const keep = (handle: QuickJSHandle) => {
    handles.push(handle);
    return handle;
  };
  let errorText: QuickJSHandle | null = null;
  const tooLarge: RenderResult = {
    ok: false,
    code: "output_too_large",
    message: `The output exceeds ${limits.maxOutputBytes} bytes`,
  };

  const fail = (errorHandle: QuickJSHandle): RenderResult => {
    keep(errorHandle);
    const text = describeError(ctx, errorText, errorHandle);
    // A section can throw an error that reads like the interrupt; only a passed deadline is a timeout.
    if (/^InternalError: interrupted/.test(text) && Date.now() >= deadline)
      return { ok: false, code: "timeout", message: `The render exceeded ${limits.timeoutMs} ms` };
    if (/out of memory/i.test(text))
      return { ok: false, code: "memory", message: `The render exceeded ${limits.memoryMb} MB` };
    return { ok: false, code: "runtime_error", message: text };
  };

  try {
    const prelude = ctx.evalCode(init.prelude, "prelude.js");
    if (prelude.error) return fail(prelude.error);
    keep(prelude.value);
    // Taken before agent code runs, so the section cannot replace them.
    const renderFn = keep(ctx.getProp(ctx.global, "__forgeRender"));
    errorText = keep(ctx.getProp(ctx.global, "__forgeErrorText"));

    const section = ctx.evalCode(job.bundle, "section.js");
    if (section.error) return fail(section.error);
    const exports = keep(section.value);

    const result = ctx.callFunction(
      renderFn,
      ctx.undefined,
      exports,
      keep(ctx.newString(job.propsJson)),
      keep(ctx.newString(job.contextJson)),
      keep(ctx.newNumber(limits.maxOutputBytes)),
    );
    if (result.error) return fail(result.error);
    const value = keep(result.value);

    if (ctx.typeof(value) !== "string") {
      const size = ctx.typeof(value) === "object" ? keep(ctx.getProp(value, "tooLarge")) : null;
      if (size && ctx.typeof(size) === "number") return tooLarge;
      return { ok: false, code: "runtime_error", message: "The render did not return markup" };
    }
    // A primitive string's length cannot be faked; checked before the string is copied out.
    const length = keep(ctx.getProp(value, "length"));
    if (ctx.typeof(length) !== "number" || ctx.getNumber(length) > limits.maxOutputBytes)
      return tooLarge;
    const html = ctx.getString(value);
    if (Buffer.byteLength(html, "utf8") > limits.maxOutputBytes) return tooLarge;
    if (startTags(html) > MAX_START_TAGS)
      return {
        ok: false,
        code: "output_too_large",
        message: `The output has more than ${MAX_START_TAGS} elements`,
      };
    return { ok: true, ...sanitizeSectionHtmlWithReport(html, { sectionId: job.sectionId }) };
  } catch (error) {
    // The WebAssembly instance itself failed, such as aborting when its memory ran out.
    const message = String((error as Error)?.message ?? error).slice(0, ERROR_TEXT_CHARS);
    if (/memory|OOM/i.test(message))
      return { ok: false, code: "memory", message: `The render exceeded ${limits.memoryMb} MB` };
    return { ok: false, code: "runtime_error", message };
  } finally {
    try {
      for (const handle of handles) if (handle.alive) handle.dispose();
      ctx.dispose();
      runtime.dispose();
    } catch {
      // A failed instance may refuse cleanup; it is unreachable after this render.
    }
  }
}

/** Turns an error into a bounded string, with a short extra budget for agent getters. */
function describeError(
  ctx: QuickJSContext,
  errorText: QuickJSHandle | null,
  errorHandle: QuickJSHandle,
): string {
  ctx.runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + ERROR_TEXT_BUDGET_MS));
  const name = ctx.typeof(errorHandle) === "object" ? ctx.getProp(errorHandle, "name") : null;
  try {
    // QuickJS's own interrupt and out-of-memory errors are recognised without running agent code.
    if (name && shortString(ctx, name, "InternalError".length) === "InternalError") {
      const message = ctx.getProp(errorHandle, "message");
      const text = shortString(ctx, message, ERROR_TEXT_CHARS) ?? "";
      message.dispose();
      return `InternalError: ${text}`;
    }
    if (!errorText) return "The prelude failed to load";
    const max = ctx.newNumber(ERROR_TEXT_CHARS);
    const result = ctx.callFunction(errorText, ctx.undefined, errorHandle, max);
    max.dispose();
    if (result.error) {
      result.error.dispose();
      return "unprintable error";
    }
    const text = shortString(ctx, result.value, ERROR_TEXT_CHARS) ?? "unprintable error";
    result.value.dispose();
    return text;
  } finally {
    name?.dispose();
  }
}

const init = workerData as RenderWorkerInit;
const port = parentPort;
if (port) {
  port.on("message", async (job: RenderJob) => port.postMessage(await render(init, job)));
  port.postMessage({ ready: true });
}
