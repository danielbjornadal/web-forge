import type { z } from "zod";
import type { Principal } from "../auth/principal";
import type { ServiceDeps } from "../services/deps";

/** What a function works with: the services, and who asks. */
export type OperationContext = { deps: ServiceDeps; principal: Principal };

type WriteMethod = "POST" | "PUT" | "PATCH" | "DELETE";

type Base<S extends z.ZodObject, A> = {
  /** The name scripts call it by. */
  name: string;
  /**
   * What it takes: the route's parameters by their names, and what REST sends in the query or
   * the body. Agents' input is checked against it; the service checks what REST sends.
   */
  input: S;
  /** Calls the service, which decides whether the principal may. */
  run(ctx: OperationContext, input: z.input<S>): Promise<A>;
  /** 201 for one that creates something. Otherwise 200, or 204 when `run` answers nothing. */
  status?: 201;
};

type ForScripts<A> = {
  /** What it does, for an agent choosing a function. */
  description: string;
  /** An answer, so that an agent knows what comes back. */
  example: NoInfer<A>;
};

/**
 * `agents` says what agents get:
 * - `read` and `write`: scripts call it; a script that may only read calls the `read` ones.
 * - `tool`: an MCP tool of its own, for what a person should be able to approve by itself.
 * - `none`: nothing, and why.
 */
type Definition<S extends z.ZodObject, A> = Base<S, A> &
  (
    | ({ agents: "read"; route: `GET /${string}` } & ForScripts<A>)
    | ({ agents: "write"; route: `${WriteMethod} /${string}` } & ForScripts<A>)
    | { agents: { tool: string } | { none: string }; route: `${"GET" | WriteMethod} /${string}` }
  );

export type Operation = Definition<z.ZodObject, unknown> & {
  method: string;
  path: string;
  /** The names of the route's parameters. */
  params: string[];
};

/**
 * Defines what Web Forge can do once: the `/v1` route and what agents get are both made from
 * the definition.
 */
export function operation<S extends z.ZodObject, A>(definition: Definition<S, A>): Operation {
  const [method = "", path = ""] = definition.route.split(" ");
  const params = [...path.matchAll(/:(\w+)/g)].map((match) => match[1] ?? "");
  const missing = params.filter((param) => !Object.hasOwn(definition.input.shape, param));
  if (missing.length > 0)
    throw new Error(`The input of ${definition.name} lacks ${missing.join(", ")} of its route`);
  return { ...(definition as Definition<z.ZodObject, unknown>), method, path, params };
}
