import { createHash, timingSafeEqual } from "node:crypto";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";
import type { Compiler } from "./compile/compiler";
import {
  compileRequestSchema,
  renderBatchRequestSchema,
  renderRequestSchema,
  scriptAnswersSchema,
  scriptRequestSchema,
} from "./contract";
import type { RenderPool } from "./engine/pool";
import type { ScriptRunner } from "./engine/script-runner";
import type { Logger } from "./logger";
import { renderSection, renderSections } from "./render";

const KB = 1024;
const MB = 1024 * KB;

export type AppDeps = {
  token: string;
  logger: Logger;
  pool: Pick<RenderPool, "render" | "renderBatch" | "ready">;
  compiler: Pick<Compiler, "compile" | "ready">;
  scripts: Pick<ScriptRunner, "start" | "resume" | "stop" | "ready">;
};

function fail(
  c: Context,
  status: ContentfulStatusCode,
  code: string,
  message: string,
  issues?: unknown,
) {
  if (status === 503) c.header("Retry-After", "1");
  return c.json({ ok: false, code, message, ...(issues === undefined ? {} : { issues }) }, status);
}

const digest = (value: string) => createHash("sha256").update(value).digest();

/** `Authorization: Bearer <SANDBOX_TOKEN>`, compared in constant time. */
function requireToken(token: string): MiddlewareHandler {
  const expected = digest(token);
  return async (c, next) => {
    const header = c.req.header("authorization") ?? "";
    const match = /^Bearer (.+)$/.exec(header);
    if (!match?.[1] || !timingSafeEqual(digest(match[1]), expected))
      return fail(c, 401, "unauthorized", "A valid bearer token is required");
    await next();
  };
}

const limit = (maxSize: number) =>
  bodyLimit({
    maxSize,
    onError: (c) => fail(c, 413, "payload_too_large", `The body exceeds ${maxSize} bytes`),
  });

/** Parses the JSON body with a schema; the error response when it does not match. */
async function readBody<S extends z.ZodType>(
  c: Context,
  schema: S,
): Promise<{ ok: true; data: z.infer<S> } | { ok: false; response: Response }> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return { ok: false, response: fail(c, 400, "bad_request", "The body is not JSON") };
  }
  const parsed = schema.safeParse(body);
  if (parsed.success) return { ok: true, data: parsed.data };
  const issues = parsed.error.issues.map((issue) => ({
    path: issue.path.map(String),
    message: issue.message,
  }));
  return {
    ok: false,
    response: fail(c, 400, "validation_failed", "The request is invalid", issues),
  };
}

export function createApp(deps: AppDeps) {
  const app = new Hono();

  app.get("/healthz", (c) => c.json({ ok: true }));
  app.get("/readyz", (c) =>
    deps.pool.ready() && deps.compiler.ready() && deps.scripts.ready()
      ? c.json({ ok: true })
      : fail(c, 503, "not_ready", "The sandbox is starting"),
  );

  app.use("/v1/*", requireToken(deps.token));

  app.post("/v1/compile", limit(4 * MB), async (c) => {
    const body = await readBody(c, compileRequestSchema);
    if (!body.ok) return body.response;
    const started = Date.now();
    const result = await deps.compiler.compile(body.data);
    deps.logger.info(
      {
        slug: body.data.slug,
        ms: Date.now() - started,
        ok: result.ok,
        stage: "diagnostics" in result ? result.diagnostics[0]?.stage : undefined,
      },
      "Compiled",
    );
    if (result.ok) return c.json(result);
    if ("diagnostics" in result) return c.json(result, 422);
    if (result.code === "busy") return fail(c, 503, result.code, result.message);
    return fail(c, 400, result.code, result.message, result.issues);
  });

  app.post("/v1/render", limit(4 * MB), async (c) => {
    const body = await readBody(c, renderRequestSchema);
    if (!body.ok) return body.response;
    const result = await renderSection(deps.pool, body.data);
    if (result.ok) return c.json(result);
    if (result.code === "busy") return fail(c, 503, result.code, result.message);
    deps.logger.info({ code: result.code }, "Render refused");
    return c.json(result, 422);
  });

  app.post("/v1/render-batch", limit(32 * MB), async (c) => {
    const body = await readBody(c, renderBatchRequestSchema);
    if (!body.ok) return body.response;
    const results = await renderSections(deps.pool, body.data.items);
    if (!Array.isArray(results)) return fail(c, 503, results.code, results.message);
    return c.json({ ok: true, results });
  });

  app.post("/v1/scripts", limit(1 * MB), async (c) => {
    const body = await readBody(c, scriptRequestSchema);
    if (!body.ok) return body.response;
    const script = await deps.scripts.start(body.data.source);
    if (!script) return fail(c, 503, "busy", "Every script worker is taken");
    return c.json({ ok: true, ...script });
  });

  app.post("/v1/scripts/:id/answers", limit(32 * MB), async (c) => {
    const body = await readBody(c, scriptAnswersSchema);
    if (!body.ok) return body.response;
    const step = await deps.scripts.resume(c.req.param("id"), body.data.answers);
    if (!step) return fail(c, 404, "not_found", "No such script waits for answers");
    return c.json({ ok: true, step });
  });

  app.delete("/v1/scripts/:id", (c) => {
    deps.scripts.stop(c.req.param("id"));
    return c.body(null, 204);
  });

  app.notFound((c) => fail(c, 404, "not_found", `No route for ${c.req.method} ${c.req.path}`));
  app.onError((error, c) => {
    deps.logger.error({ err: error }, "Unhandled error");
    return fail(c, 500, "internal_error", "Something went wrong");
  });

  return app;
}
