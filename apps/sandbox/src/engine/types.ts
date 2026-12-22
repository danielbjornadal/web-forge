export type RenderLimits = { timeoutMs: number; memoryMb: number; maxOutputBytes: number };

/** `worker_failed`: the render worker failed or stopped, not the section. */
export type RenderErrorCode =
  | "timeout"
  | "memory"
  | "output_too_large"
  | "runtime_error"
  | "worker_failed";

/** The section's sanitized HTML, and what the sanitizer removed from it. */
export type RenderResult =
  | { ok: true; html: string; removed: string[] }
  | { ok: false; code: RenderErrorCode; message: string };

/** A render as the worker receives it: props and context already serialised. */
export type RenderJob = {
  bundle: string;
  propsJson: string;
  contextJson: string;
  /** The section whose id prefixes the ids in its HTML. */
  sectionId: string;
  limits: RenderLimits;
};

export type RenderWorkerInit = { prelude: string; wasmModule: WebAssembly.Module };
