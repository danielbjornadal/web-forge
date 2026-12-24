import { type Context, Hono } from "hono";
import { ZodRealError, z } from "zod";
import type { AppEnv } from "../../env";
import { operations } from "../../operations";
import { type Operation, statusOf } from "../../operations/operation";
import type { ServiceDeps } from "../../services/deps";
import { intQuery, readJson } from "./http";

/**
 * What a request sends besides the route's parameters: the query of a GET, integers in the
 * query of a DELETE, and otherwise the JSON body, which has to be an object.
 */
async function sentWith(
  c: Context<AppEnv>,
  method: string,
  names: string[],
): Promise<Record<string, unknown>> {
  if (method === "GET") return c.req.query();
  if (method === "DELETE")
    return Object.fromEntries(names.map((name) => [name, intQuery(c, name)]));
  const body = await readJson(c);
  z.looseObject({}).parse(body);
  return body as Record<string, unknown>;
}

/**
 * The route's parameters with what the request sends, which may not name one of them. Only the
 * body of a PUT may hold the name it is saved under, and the address decides.
 */
async function inputOf(c: Context<AppEnv>, { method, params, input }: Operation) {
  const fromPath: Record<string, unknown> = c.req.param();
  const others = Object.keys(input.shape).filter((key) => !params.includes(key));
  if (others.length === 0) return fromPath;
  const sent = await sentWith(c, method, others);
  const refused = method === "PUT" ? params.slice(0, -1) : params;
  const keys = refused.filter((param) => Object.hasOwn(sent, param));
  if (keys.length > 0)
    throw new ZodRealError([
      {
        code: "unrecognized_keys",
        keys,
        path: [],
        input: sent,
        message: `Unrecognized key: "${keys[0]}"`,
      },
    ]);
  return { ...sent, ...fromPath };
}

/** The `/v1` route of every definition. The services check the input and the permission. */
export function operationRoutes(deps: ServiceDeps) {
  const app = new Hono<AppEnv>();
  for (const operation of operations) {
    if (operation.route === null) continue;
    app.on(operation.method, operation.path, async (c) => {
      const answer = await operation.run(
        { deps, principal: c.get("principal") },
        await inputOf(c, operation),
      );
      return answer === undefined
        ? c.body(null, 204)
        : c.json(answer as object, statusOf(operation, answer));
    });
  }
  return app;
}
