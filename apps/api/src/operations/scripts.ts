import { AppError } from "../errors";
import type { SandboxClient, ScriptAnswer, ScriptCall, ScriptStep } from "../services/sandbox";
import { workSlots } from "../services/work-slots";
import {
  agentFunctions,
  type CallError,
  callError,
  callFunction,
  type FunctionContext,
  unknownFunction,
} from "./functions";
import { type AgentFunction, statusOf } from "./operation";

/** What a script may call: `read` the functions that read, `write` those that change data too. */
export type ScriptAccess = "read" | "write";

/** The limits agents are told; the sandbox holds a script to the first two and to its result's length. */
export const SCRIPT_TOTAL_MS = 45_000;
export const SCRIPT_COMPUTE_MS = 2_000;
export const SCRIPT_RESULT_CHARS = 64_000;
export const SCRIPT_SOURCE_CHARS = 64 * 1024;
export const SCRIPT_CALLS = 100;

/** What the answers of one script may add up to; the sandbox takes at most 32 MB in a request. */
const MAX_ANSWER_BYTES = 16 * 1024 * 1024;
/** What an answer of the sandbox may take beyond the script's own time. */
const SANDBOX_GRACE_MS = 2_000;

/** The sandbox has four script workers, and a waiting script keeps its one. */
const slots = workSlots({ max: 4, perOwner: 2, maxWaiting: 10, maxWaitingPerOwner: 3 });

/** One call as an agent sees it: `ids` are the ones it named, `created` the one it made. */
export type CallRecord = {
  name: string;
  ids?: Record<string, string>;
  created?: string;
  ok: boolean;
  error?: CallError;
};

export type ScriptOutcome = { calls: CallRecord[] } & (
  | { ok: true; result: unknown }
  | { ok: false; reason: string; message: string }
);

/** Why a script may not call the function, when it may not. */
function refusalOf(operation: AgentFunction | undefined, name: string, access: ScriptAccess) {
  if (!operation) return unknownFunction(name);
  if (operation.agents === "confirm")
    return { code: "needs_confirm", message: `Scripts cannot call ${name}: use forge_confirm` };
  if (operation.agents === "write" && access === "read")
    return { code: "read_only", message: `${name} changes data: run the script with forge_write` };
  return null;
}

/** The ids of what a call is about, besides the site: the route's parameters, or the ids it takes. */
function idsOf(operation: AgentFunction, input: Record<string, unknown> | null) {
  const named =
    operation.route === null
      ? Object.keys(operation.input.shape).filter((name) => name.endsWith("Id"))
      : operation.params;
  const ids = named.filter((name) => name !== "siteId" && input?.[name]);
  if (operation.agents === "read" || ids.length === 0) return undefined;
  return Object.fromEntries(ids.map((id) => [id, String(input?.[id])]));
}

/** The id of what a call created: `{ customer: { id } }`, or `{ sectionId, page }` for a section. */
function createdId(operation: AgentFunction, answer: unknown): string | undefined {
  if (typeof answer !== "object" || answer === null || statusOf(operation, answer) !== 201)
    return undefined;
  const [made] = Object.values(answer);
  const id = "sectionId" in answer ? answer.sectionId : made?.id;
  return typeof id === "string" ? id : undefined;
}

/** Makes one call for the script when the script and the key may, and answers it. */
async function answerCall(ctx: FunctionContext, access: ScriptAccess, call: ScriptCall) {
  const answered = (answer: object): ScriptAnswer => ({
    id: call.id,
    answer: JSON.stringify(answer),
  });
  const refuse = (error: CallError, ids?: Record<string, string>) => ({
    answer: answered({ ok: false, error }),
    record: { name: call.name, ...(ids && { ids }), ok: false, error } satisfies CallRecord,
  });
  const operation = agentFunctions.get(call.name);
  const refusal = refusalOf(operation, call.name, access);
  if (!operation || refusal) return refuse(refusal ?? unknownFunction(call.name));
  let ids: Record<string, string> | undefined;
  try {
    const input = JSON.parse(call.input);
    ids = idsOf(operation, input);
    const value = await callFunction(operation, ctx, input);
    const created = createdId(operation, value);
    return {
      answer: answered({ ok: true, value: value ?? null }),
      record: {
        name: call.name,
        ...(ids && { ids }),
        ...(created && { created }),
        ok: true,
      } satisfies CallRecord,
    };
  } catch (error) {
    return refuse(callError(error, call.name, ctx.logger), ids);
  }
}

/** Calls a script started together, in order, in groups that may be made at the same time. */
function groupsOf(calls: ScriptCall[]): ScriptCall[][] {
  const groups: ScriptCall[][] = [];
  for (const call of calls) {
    const group = groups.at(-1);
    const together = agentFunctions.get(call.name)?.parallel ?? 1;
    if (group && group.length < together && group[0]?.name === call.name) group.push(call);
    else groups.push([call]);
  }
  return groups;
}

/**
 * Runs an agent's script in the sandbox. The script only names functions and their input; each
 * call is made here, as the principal, in order, and one at a time unless its function is one
 * whose calls may be made in parallel. What was changed before a
 * script fails stays, so the outcome lists every call.
 */
export async function runScript(
  ctx: FunctionContext,
  access: ScriptAccess,
  source: string,
): Promise<ScriptOutcome> {
  const { deps, principal } = ctx;
  const sandbox = deps.customSections.sandbox;
  if (!sandbox)
    throw new AppError("sandbox_not_configured", "Scripts need the sandbox, and the API has none");
  deps.limits?.take(principal, "script");
  const owner = principal.kind === "api_key" ? principal.workspaceId : principal.userId;
  return slots.run(new Set([owner]), async () => {
    const started = performance.now();
    const outcome = await follow(ctx, access, sandbox, source);
    // Names and counts only: scripts and their results hold what customers wrote.
    ctx.logger.info(
      {
        access,
        ms: Math.round(performance.now() - started),
        calls: countCalls(outcome.calls),
        ...(!outcome.ok && { failed: outcome.reason }),
      },
      "Ran a script",
    );
    return outcome;
  });
}

/** How many times each function was called. */
export function countCalls(calls: CallRecord[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { name } of calls) {
    const known = agentFunctions.has(name) ? name : "unknown";
    counts[known] = (counts[known] ?? 0) + 1;
  }
  return counts;
}

/** Starts the script and answers its calls until it ends. */
async function follow(
  ctx: FunctionContext,
  access: ScriptAccess,
  sandbox: SandboxClient,
  source: string,
): Promise<ScriptOutcome> {
  const deadline = performance.now() + SCRIPT_TOTAL_MS;
  const left = () => deadline - performance.now();
  const calls: CallRecord[] = [];
  let answerBytes = 0;
  const failed = (reason: string, message: string): ScriptOutcome => ({
    ok: false,
    reason,
    message,
    calls,
  });
  const timedOut = () =>
    failed("timeout", `The script ran for more than ${SCRIPT_TOTAL_MS / 1000} seconds`);

  const script = await sandbox.startScript(source, SCRIPT_TOTAL_MS + SANDBOX_GRACE_MS);
  let step: ScriptStep | null = script.step;
  try {
    while (step?.state === "paused") {
      const answers: ScriptAnswer[] = [];
      for (const group of groupsOf(step.calls)) {
        if (left() <= 0) return timedOut();
        if (calls.length + group.length > SCRIPT_CALLS)
          return failed("call_limit", `A script may make at most ${SCRIPT_CALLS} calls`);
        const made = await Promise.all(group.map((call) => answerCall(ctx, access, call)));
        for (const { answer, record } of made) {
          calls.push(record);
          answers.push(answer);
          answerBytes += Buffer.byteLength(answer.answer);
        }
        if (answerBytes > MAX_ANSWER_BYTES)
          return failed("read_limit", "The answers to the script's calls are too large in all");
      }
      if (left() <= 0) return timedOut();
      step = await sandbox.answerScript(script.id, answers, left() + SANDBOX_GRACE_MS);
    }
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return failed("sandbox", error.message);
  } finally {
    if (step?.state === "paused") await sandbox.stopScript(script.id);
  }
  if (!step) return left() <= 0 ? timedOut() : failed("sandbox", "The sandbox stopped the script");
  if (step.state === "failed") return failed(step.code, step.message);
  return { ok: true, result: JSON.parse(step.result), calls };
}
