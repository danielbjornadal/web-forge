import { type Context, Hono } from "hono";
import { ZodRealError, z } from "zod";
import type { AppEnv } from "../../env";
import { operations } from "../../operations";
import type { Operation } from "../../operations/operation";
import type { ServiceDeps } from "../../services/deps";
import { readJson } from "./http";

/** The query of a GET, or the JSON body of any other request, which has to be an object. */
async function sentWith(c: Context<AppEnv>, method: string): Promise<Record<string, unknown>> {
  if (method === "GET") return c.req.query();
  const body = await readJson(c);
  z.looseObject({}).parse(body);
  return body as Record<string, unknown>;
}

/** The route's parameters with what the request sends, which may not name one of them. */
async function inputOf(c: Context<AppEnv>, { method, params, input }: Operation) {
  const fromPath: Record<string, unknown> = c.req.param();
  if (Object.keys(input.shape).every((key) => params.includes(key))) return fromPath;
  const sent = await sentWith(c, method);
  const keys = params.filter((param) => Object.hasOwn(sent, param));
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
  for (const operation of operations)
    app.on(operation.method, operation.path, async (c) => {
      const answer = await operation.run(
        { deps, principal: c.get("principal") },
        await inputOf(c, operation),
      );
      return answer === undefined
        ? c.body(null, 204)
        : c.json(answer as object, operation.status ?? 200);
    });
  return app;
}
