import { ZodError } from "zod";
import { AppError } from "../errors";
import type { Logger } from "../logger";
import { functionHint } from "./hints";
import { operations } from "./index";
import type { AgentFunction, Operation, OperationContext } from "./operation";

export type FunctionContext = OperationContext & { logger: Logger };

/** Why a call was refused, and what to do about it. */
export type CallError = { code: string; message: string; details?: unknown; hint?: string };

const isFunction = (operation: Operation): operation is AgentFunction =>
  typeof operation.agents === "string";

/** What agents call by name. */
export const agentFunctions = new Map(
  operations.filter(isFunction).map((operation) => [operation.name, operation]),
);

/**
 * Runs a function for an agent, with its input checked. A change that was made is never
 * answered as refused: when what `answer` adds cannot be read, such as with a key that may
 * only write, the agent gets the answer `/v1` gives.
 */
export async function callFunction(
  operation: AgentFunction,
  ctx: FunctionContext,
  input: unknown,
): Promise<unknown> {
  const parsed = operation.input.parse(input);
  const taken = operation.prepare?.(parsed) ?? parsed;
  const value = await operation.run(ctx, taken);
  if (!operation.answer) return value;
  try {
    return await operation.answer(value, ctx, taken);
  } catch (error) {
    if (operation.agents === "read") throw error;
    if (!(error instanceof AppError))
      ctx.logger.error(
        { err: error, function: operation.name },
        "An answer could not be completed",
      );
    return value;
  }
}

export const unknownFunction = (name: string): CallError => ({
  code: "unknown_function",
  message: `There is no function ${name}; forge_search lists them`,
});

/**
 * The first issue at each path. zod reports a length limit beside the type error when a
 * value of the wrong type has a length too (a string sent for a list), which misleads.
 */
export function firstIssuePerPath(issues: ZodError["issues"]) {
  const seen = new Set<string>();
  return issues.filter((issue) => {
    const key = JSON.stringify(issue.path.map(String));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const problems = (error: ZodError) =>
  firstIssuePerPath(error.issues)
    .map((issue) => `${issue.path.map(String).join(".") || "input"}: ${issue.message}`)
    .join("; ");

/** The refusal of a call that failed with `error`. */
export function callError(error: unknown, name: string, logger: Logger): CallError {
  if (error instanceof ZodError)
    return {
      code: "validation_failed",
      message: `The input of ${name} is invalid: ${problems(error)}`,
      hint: `Fix the input and call it again; forge_search shows what ${name} takes.`,
    };
  if (!(error instanceof AppError)) {
    logger.error({ err: error, function: name }, "A function failed for an agent");
    return { code: "internal_error", message: "Something went wrong; try again later." };
  }
  const hint = functionHint(name, error.code, error.details);
  return {
    code: error.code,
    message: error.message,
    ...(error.details !== undefined && { details: error.details }),
    ...(hint && { hint }),
  };
}
