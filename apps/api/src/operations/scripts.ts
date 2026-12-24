import { ZodError } from "zod";
import { AppError } from "../errors";
import type { Logger } from "../logger";
import type { SandboxClient, ScriptAnswer, ScriptCall, ScriptStep } from "../services/sandbox";
import { workSlots } from "../services/work-slots";
import { operations } from "./index";
import type { Operation, OperationContext } from "./operation";

/** What a script may call: `read` the functions that read, `write` those that change data too. */
export type ScriptAccess = "read" | "write";

/** The limits agents are told; the sandbox holds a script to the first two and to its result's length. */
export const SCRIPT_TOTAL_MS = 30_000;
export const SCRIPT_COMPUTE_MS = 2_000;
export const SCRIPT_RESULT_CHARS = 64_000;
export const SCRIPT_SOURCE_CHARS = 64 * 1024;
export const SCRIPT_CALLS = 100;

/** What the answers of one script may add up to; the sandbox takes at most 32 MB in a request. */
const MAX_ANSWER_BYTES = 16 * 1024 * 1024;
/** What an answer of the sandbox may take beyond the script's own time. */
const SANDBOX_GRACE_MS = 2_000;

/** The sandbox has two script workers, and a waiting script keeps its one. */
const slots = workSlots({ max: 2, perOwner: 1, maxWaiting: 10, maxWaitingPerOwner: 3 });

type ScriptContext = OperationContext & { logger: Logger };

type FunctionOperation = Extract<Operation, { agents: ScriptAccess }>;

const isFunction = (operation: Operation): operation is FunctionOperation =>
  operation.agents === "read" || operation.agents === "write";

/** What scripts can call, by name. */
export const scriptFunctions = new Map(
  operations.filter(isFunction).map((operation) => [operation.name, operation]),
);

type CallError = { code: string; message: string; details?: unknown };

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

const refusal = (code: string, message: string, details?: unknown): CallError => ({
  code,
  message,
  ...(details !== undefined && { details }),
});

function unknownFunction(name: string): CallError {
  const operation = operations.find((candidate) => candidate.name === name);
  if (operation && typeof operation.agents === "object" && "tool" in operation.agents)
    return refusal(
      "own_tool",
      `Scripts cannot call ${name}: use the tool ${operation.agents.tool}`,
    );
  return refusal("unknown_function", `There is no function ${name}; forge_search lists them`);
}

function callError(error: unknown, name: string, logger: Logger): CallError {
  if (error instanceof AppError) return refusal(error.code, error.message, error.details);
  if (error instanceof ZodError)
    return refusal(
      "validation_failed",
      `The input of ${name} is invalid: ${error.issues
        .map((issue) => `${issue.path.map(String).join(".") || "input"}: ${issue.message}`)
        .join("; ")}`,
    );
  logger.error({ err: error, function: name }, "A script's call failed");
  return refusal("internal_error", "Something went wrong");
}

/** The ids of the route's parameters besides the site's. */
function idsOf(operation: FunctionOperation, input: Record<string, unknown>) {
  const ids = operation.params.filter((param) => param !== "siteId");
  if (operation.agents === "read" || ids.length === 0) return undefined;
  return Object.fromEntries(ids.map((id) => [id, String(input[id])]));
}

/** The id in the answer of a function that creates something, such as `{ customer: { id } }`. */
function createdId(operation: FunctionOperation, answer: unknown): string | undefined {
  if (operation.status !== 201 || typeof answer !== "object" || answer === null) return undefined;
  const [made] = Object.values(answer);
  return typeof made?.id === "string" ? made.id : undefined;
}

/** Makes one call for the script when the script and the key may, and answers it. */
async function answerCall(ctx: ScriptContext, access: ScriptAccess, call: ScriptCall) {
  const refuse = (error: CallError, ids?: Record<string, string>) => ({
    answer: JSON.stringify({ ok: false, error }),
    record: { name: call.name, ...(ids && { ids }), ok: false, error } satisfies CallRecord,
  });
  const operation = scriptFunctions.get(call.name);
  if (!operation) return refuse(unknownFunction(call.name));
  if (operation.agents === "write" && access === "read")
    return refuse(
      refusal("read_only", `${call.name} changes data: run the script with forge_write`),
    );
  let ids: Record<string, string> | undefined;
  try {
    const input = operation.input.parse(JSON.parse(call.input)) as Record<string, unknown>;
    ids = idsOf(operation, input);
    const value = await operation.run(ctx, input);
    const created = createdId(operation, value);
    return {
      answer: JSON.stringify({ ok: true, value: value ?? null }),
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

/**
 * Runs an agent's script in the sandbox. The script only names functions and their input; each
 * call is made here, as the principal, one at a time and in order. What was changed before a
 * script fails stays, so the outcome lists every call.
 */
export async function runScript(
  ctx: ScriptContext,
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
    const known = scriptFunctions.has(name) ? name : "unknown";
    counts[known] = (counts[known] ?? 0) + 1;
  }
  return counts;
}

/** Starts the script and answers its calls until it ends. */
async function follow(
  ctx: ScriptContext,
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
      for (const call of step.calls) {
        if (left() <= 0) return timedOut();
        if (calls.length >= SCRIPT_CALLS)
          return failed("call_limit", `A script may make at most ${SCRIPT_CALLS} calls`);
        const { answer, record } = await answerCall(ctx, access, call);
        calls.push(record);
        answers.push({ id: call.id, answer });
        answerBytes += Buffer.byteLength(answer);
        if (answerBytes > MAX_ANSWER_BYTES)
          return failed("read_limit", "The answers to the script's calls are too large in all");
      }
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
