export type ScriptLimits = {
  /** From the start to the result, the waiting for answers included. */
  totalMs: number;
  /** The script's own computing, added up over its steps. */
  computeMs: number;
  memoryMb: number;
  maxResultChars: number;
};

/** A function the script called; it waits for the answer. */
export type ScriptCall = { id: number; name: string /** JSON. */; input: string };

/** `answer` is JSON: `{ "ok": true, "value" }`, or `{ "ok": false, "error": { "code", "message", "details"? } }`. */
export type ScriptAnswer = { id: number; answer: string };

/**
 * `timeout`: out of computing time or of time in all. `stuck`: it waits for something no answer
 * brings. `worker_failed`: the worker failed or stopped, not the script.
 */
export type ScriptErrorCode =
  | "timeout"
  | "memory"
  | "result_too_large"
  | "runtime_error"
  | "stuck"
  | "worker_failed";

/** Where a script is: waiting for the answers to `calls`, finished with `result` (JSON), or failed. */
export type ScriptStep =
  | { state: "paused"; calls: ScriptCall[] }
  | { state: "finished"; result: string }
  | { state: "failed"; code: ScriptErrorCode; message: string };

export type ScriptWorkerInit = { wasmModule: WebAssembly.Module; limits: ScriptLimits };

export type ScriptWorkerRequest =
  | { kind: "start"; source: string }
  | { kind: "answers"; answers: ScriptAnswer[] };

/** `computeMs` is what the script has used so far. */
export type ScriptWorkerReply = { step: ScriptStep; computeMs: number };
