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

/** Runs a function for an agent, with its input checked. */
export async function callFunction(
  operation: AgentFunction,
  ctx: OperationContext,
  input: unknown,
): Promise<unknown> {
  const parsed = operation.input.parse(input);
  const value = await operation.run(ctx, operation.prepare?.(parsed) ?? parsed);
  return operation.answer ? operation.answer(value, ctx) : value;
}

export const unknownFunction = (name: string): CallError => ({
  code: "unknown_function",
  message: `There is no function ${name}; forge_search lists them`,
});

const problems = (error: ZodError) =>
  error.issues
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
  const hint = functionHint(error.code, error.details);
  return {
    code: error.code,
    message: error.message,
    ...(error.details !== undefined && { details: error.details }),
    ...(hint && { hint }),
  };
}
