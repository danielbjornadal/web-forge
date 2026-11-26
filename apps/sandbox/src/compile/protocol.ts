import type { Fields } from "@forge/schema";
import type { Diagnostic, DiagnosticStage } from "../contract";

/**
 * A worker either emits the kit's declarations once and is then terminated,
 * which returns the memory of that program, or compiles with them.
 */
export type CompileWorkerInit =
  | { task: "emit" }
  | { task: "compile"; siteStylesheet: string; declarations: Record<string, string> };

export type CompileWorkerRequest = { id: string; source: string; fields: Fields };

export type StaticResult =
  | { ok: true; css: string; propsType: string }
  | { ok: false; diagnostics: Diagnostic[] };

export type CompileWorkerMessage =
  | { type: "declarations"; declarations: Record<string, string> }
  | { type: "ready" }
  | { type: "stage"; id: string; stage: DiagnosticStage }
  | { type: "result"; id: string; result: StaticResult };
