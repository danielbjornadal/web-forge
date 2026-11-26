export type RenderLimits = { timeoutMs: number; memoryMb: number; maxOutputBytes: number };

export type RenderErrorCode = "timeout" | "memory" | "output_too_large" | "runtime_error";

export type RenderResult =
  | { ok: true; html: string }
  | { ok: false; code: RenderErrorCode; message: string };

/** A render as the worker receives it: props and context already serialised. */
export type RenderJob = {
  bundle: string;
  propsJson: string;
  contextJson: string;
  limits: RenderLimits;
};

export type RenderWorkerInit = { prelude: string; wasmModule: WebAssembly.Module };
