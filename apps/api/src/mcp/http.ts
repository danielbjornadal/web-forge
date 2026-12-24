import { hostHeaderValidation, originValidation } from "@modelcontextprotocol/hono";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { Hono, type MiddlewareHandler } from "hono";
import { authenticateApiKey } from "../auth/api-keys";
import type { Principal } from "../auth/principal";
import type { AppEnv } from "../env";
import type { ErrorBody } from "../errors";
import type { Logger } from "../logger";
import type { ServiceDeps } from "../services/deps";
import { createForgeMcpServer } from "./server";
import type { McpOptions } from "./tool";

/** Largest MCP request body: room for a 10 MB upload as base64 inside its JSON-RPC message. */
const MCP_BODY_LIMIT = 16 * 1024 * 1024;

type RequestIdentity = { principal: Principal; logger: Logger; scripts: boolean };

function unauthorized(message: string, challenge: string) {
  const body: ErrorBody = { error: { code: "unauthorized", message } };
  return Response.json(body, { status: 401, headers: { "WWW-Authenticate": challenge } });
}

/**
 * The MCP endpoint: stateless Streamable HTTP at `POST /mcp`, one fresh server per
 * request acting as the request's API key. Host and Origin are checked first (DNS
 * rebinding), then the key, before the body is read. With `?tools=code`, and a sandbox to run
 * them, scripts take the place of the tools they cover.
 */
export function mcpRoutes(
  deps: ServiceDeps,
  options: McpOptions,
  limiter?: MiddlewareHandler<AppEnv>,
) {
  const handler = createMcpHandler(
    ({ authInfo }) => {
      const identity = authInfo?.extra as RequestIdentity | undefined;
      if (!identity) throw new Error("An MCP request reached the server without a principal");
      const { scripts, ...who } = identity;
      return createForgeMcpServer({ deps, options, ...who }, { scripts });
    },
    {
      maxRequestBodySize: MCP_BODY_LIMIT,
      onerror: (error) => deps.logger.warn({ err: error }, "MCP request failed"),
    },
  );

  const app = new Hono<AppEnv>();
  app.use("*", hostHeaderValidation(options.allowedHosts));
  app.use("*", originValidation(options.allowedHosts));
  if (limiter) app.use("*", limiter);
  app.post("/", async (c) => {
    const match = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(c.req.header("authorization") ?? "");
    if (!match?.[1])
      return unauthorized(
        "Send an API key as Authorization: Bearer <key>",
        'Bearer realm="web-forge"',
      );
    const principal = await authenticateApiKey(deps.db, match[1], deps.clock.now());
    if (!principal)
      return unauthorized(
        "The API key is invalid or revoked",
        'Bearer realm="web-forge", error="invalid_token"',
      );
    const extra: RequestIdentity = {
      principal,
      logger: c.get("logger"),
      scripts: c.req.query("tools") === "code" && deps.customSections.sandbox !== null,
    };
    return handler.fetch(c.req.raw, {
      authInfo: {
        token: "",
        clientId: principal.kind === "api_key" ? principal.keyId : principal.userId,
        scopes: principal.kind === "api_key" ? principal.scopes : [],
        extra,
      },
    });
  });
  app.all("/", (c) =>
    c.json(
      { error: { code: "method_not_allowed", message: "The MCP endpoint takes POST only" } },
      405,
      { Allow: "POST" },
    ),
  );
  return app;
}
