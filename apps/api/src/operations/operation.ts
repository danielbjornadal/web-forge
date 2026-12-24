import type { z } from "zod";
import type { Principal } from "../auth/principal";
import type { ServiceDeps } from "../services/deps";

/** What a function works with: the services, and who asks. */
export type OperationContext = { deps: ServiceDeps; principal: Principal };

/**
 * How agents call a function:
 * - `read` and `write`: from a script; a script that may only read calls the `read` ones.
 * - `confirm`: one at a time with `forge_confirm`, for what a person should be able to approve:
 *   deleting, what visitors see, who has access, and e-mail to customers.
 */
export type AgentAccess = "read" | "write" | "confirm";

type WriteMethod = "POST" | "PUT" | "PATCH" | "DELETE";
type AnyRoute = `${"GET" | WriteMethod} /${string}`;

type Base<S extends z.ZodObject, A> = {
  /** The name agents call it by. */
  name: string;
  /**
   * What it takes: the route's parameters by their names, and what REST sends in the query or
   * the body. Agents' input is checked against it; the service checks what REST sends.
   */
  input: S;
  /** Calls the service, which decides whether the principal may. */
  run(ctx: OperationContext, input: z.output<S>): Promise<A>;
  /** 201 for one that creates something. Otherwise 200, or 204 when `run` answers nothing. */
  status?: 201 | ((answer: A) => 200 | 201);
};

type ForAgents<S extends z.ZodObject, A, B> = {
  /** What it does, for an agent choosing a function. */
  description: string;
  /**
   * How many calls of it that a script starts together are made at the same time; 1 when
   * absent. For a slow function whose calls do not touch each other's data.
   */
  parallel?: number;
  /** Fills in what REST leaves to its client. */
  prepare?(input: z.output<S>): z.output<S>;
} & (
  | {
      answer?: undefined;
      /** An answer, so that an agent knows what comes back; undefined when nothing does. */
      example: NoInfer<A>;
    }
  | {
      /** What agents get in place of the answer of REST. */
      answer(value: A, ctx: OperationContext, input: z.output<S>): B | Promise<B>;
      example: NoInfer<B>;
    }
);

/**
 * `route` is null for a function only agents have. `agents` says how agents call it; for a
 * route they do not call, `tool` names the tool that does the same, and `none` says why not.
 */
type Definition<S extends z.ZodObject, A, B> = Base<S, A> &
  (
    | ({ agents: "read"; route: `GET /${string}` | null } & ForAgents<S, A, B>)
    | ({ agents: "write"; route: `${WriteMethod} /${string}` | null } & ForAgents<S, A, B>)
    | ({ agents: "confirm"; route: AnyRoute | null } & ForAgents<S, A, B>)
    | { agents: { tool: string } | { none: string }; route: AnyRoute }
  );

type Erased = Definition<z.ZodObject, unknown, unknown>;

export type Operation = Erased & {
  method: string;
  path: string;
  /** The names of the route's parameters. */
  params: string[];
};

/** An operation agents call by its name. */
export type AgentFunction = Extract<Operation, { agents: AgentAccess }>;

/**
 * Defines what Web Forge can do once: the `/v1` route and what agents get are both made from
 * the definition.
 */
export function operation<S extends z.ZodObject, A, B = A>(
  definition: Definition<S, A, B>,
): Operation {
  const [method = "", path = ""] = definition.route?.split(" ") ?? [];
  const params = [...path.matchAll(/:(\w+)/g)].map((match) => match[1] ?? "");
  const missing = params.filter((param) => !Object.hasOwn(definition.input.shape, param));
  if (missing.length > 0)
    throw new Error(`The input of ${definition.name} lacks ${missing.join(", ")} of its route`);
  return { ...(definition as unknown as Erased), method, path, params };
}

/** The status of a function's route for an answer that is not empty. */
export const statusOf = ({ status }: Operation, answer: unknown) =>
  typeof status === "function" ? status(answer) : (status ?? 200);

/** A function that deletes or ends something and answers nothing. */
export const removal = <S extends z.ZodObject>(definition: {
  name: string;
  route: `DELETE /${string}`;
  description: string;
  input: S;
  run(ctx: OperationContext, input: z.output<S>): Promise<void>;
}): Operation => operation({ ...definition, agents: "confirm", example: undefined });
