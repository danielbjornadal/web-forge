import type {
  CallToolResult,
  ContentBlock,
  McpServer,
  StandardSchemaWithJSON,
  ToolAnnotations,
} from "@modelcontextprotocol/server";
import { ZodError, z } from "zod";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import type { Logger } from "../logger";
import { firstIssuePerPath } from "../operations/functions";
import { functionHint } from "../operations/hints";
import type { ServiceDeps } from "../services/deps";
import type { ScreenshotSettings } from "./screenshot";
import { ToolFailure } from "./tool-failure";

export type McpOptions = {
  /** Hostnames the `Host` and `Origin` headers of an MCP request may name. */
  allowedHosts: string[];
  /** The screenshot service; `forge_screenshot_page` exists only when it is configured. */
  screenshot: ScreenshotSettings | null;
};

/** What every tool of one MCP request works with. */
export type ToolContext = {
  deps: ServiceDeps;
  principal: Principal;
  logger: Logger;
  options: McpOptions;
};

export type ToolOutput =
  | { summary: string; data: Record<string, unknown> }
  | { summary: string; content: ContentBlock[]; data?: Record<string, unknown> };

/** The site a tool works with. */
export const siteId = z.string().describe("The site's id, from createSite or listSites.");

const closedWorld = { openWorldHint: false } satisfies ToolAnnotations;

/** Annotation presets: reads; additive writes; writes that set a value; writes that remove or replace content. */
export const annotations = {
  read: { ...closedWorld, readOnlyHint: true },
  create: { ...closedWorld, readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  update: { ...closedWorld, readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  remove: { ...closedWorld, readOnlyHint: false, destructiveHint: true, idempotentHint: true },
} satisfies Record<string, ToolAnnotations>;

/**
 * Lets every argument through the SDK and keeps the schema's JSON Schema for
 * `tools/list`. The tool parses the arguments itself, so invalid ones answer in the
 * same `{ code, message, details }` shape as every other refusal.
 */
function documented<S extends z.ZodType>(schema: S): StandardSchemaWithJSON<z.input<S>> {
  const standard = schema["~standard"];
  return {
    "~standard": {
      version: 1,
      vendor: "forge",
      validate: (value: unknown) => ({ value: value as z.input<S> }),
      jsonSchema: standard.jsonSchema,
    },
  } as StandardSchemaWithJSON<z.input<S>>;
}

/**
 * What an agent should do about the refusals of the tools themselves, by code or
 * `<code>:<details.reason>`. The rest are those of the functions.
 */
export const toolHints: Partial<Record<string, string>> = {
  validation_failed:
    "Fix the arguments listed in details (path and message) and call the tool again. Send lists and objects as JSON values, not as strings holding JSON.",
  script_failed:
    "details.calls lists every call the script made. The changes among them stay: go on from there instead of running the same script again.",
  "script_failed:result_too_large":
    "The changes the script made stay. Read again with forge_read and return less: count, filter, or pick the properties you need.",
  "script_failed:call_limit":
    "details.calls lists the calls made, and their changes stay. Go on with the rest in another script; list functions take a larger limit.",
  sandbox_not_configured:
    "This installation cannot run scripts. Ask the operator to set up the sandbox.",
  busy: "The screenshot service is busy. Wait details.retryAfterSeconds seconds and try again.",
  timeout: "The page took too long to capture. Try again, or capture with fullPage false.",
  navigation_failed:
    "The preview page did not load. Check that the page path exists: getSite answers the paths.",
  image_too_large: "Capture with fullPage false, or capture the page in parts.",
};

function hintFor(tool: string, { code, details }: AppError | ToolFailure) {
  const reason = (details as { reason?: unknown } | undefined)?.reason;
  return (
    toolHints[`${code}:${String(reason)}`] ?? toolHints[code] ?? functionHint(tool, code, details)
  );
}

function errorBody(tool: string, error: unknown, logger: Logger) {
  if (error instanceof AppError || error instanceof ToolFailure) {
    const hint = (error instanceof ToolFailure ? error.hint : undefined) ?? hintFor(tool, error);
    return {
      code: error.code,
      message: error.message,
      ...(error.details !== undefined && { details: error.details }),
      ...(hint && { hint }),
    };
  }
  if (error instanceof ZodError)
    return {
      code: "validation_failed",
      message: "The arguments are invalid",
      details: firstIssuePerPath(error.issues).map((issue) => ({
        path: issue.path.map(String),
        message: issue.message,
      })),
      hint: toolHints.validation_failed,
    };
  logger.error({ err: error, tool }, "MCP tool failed");
  return { code: "internal_error", message: "Something went wrong; try again later." };
}

/** A tool error result: `isError` with the JSON `{ code, message, details?, hint? }`. */
function toolError(tool: string, error: unknown, logger: Logger): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(errorBody(tool, error, logger)) }],
  };
}

export type ToolDefinition<S extends z.ZodObject> = {
  title: string;
  description: string;
  input: S;
  output?: z.ZodType;
  annotations: ToolAnnotations;
};

/**
 * Registers a tool whose arguments are parsed with `input` and whose result is
 * `structuredContent` with a summary line and the same data as JSON text, for
 * clients that read only text. Every failure becomes a tool error.
 */
export function defineTool<S extends z.ZodObject>(
  server: McpServer,
  ctx: ToolContext,
  name: string,
  definition: ToolDefinition<S>,
  run: (args: z.output<S>) => Promise<ToolOutput>,
): void {
  server.registerTool(
    name,
    {
      title: definition.title,
      description: definition.description,
      inputSchema: documented(definition.input),
      ...(definition.output && { outputSchema: documented(definition.output) }),
      annotations: { title: definition.title, ...definition.annotations },
    },
    async (raw: unknown): Promise<CallToolResult> => {
      try {
        const output = await run(definition.input.parse(raw ?? {}));
        if ("content" in output) {
          const { data, summary } = output;
          const content: ContentBlock[] = summary
            ? [...output.content, { type: "text", text: summary }]
            : output.content;
          if (!data) return { content };
          return {
            structuredContent: data,
            content: [...content, { type: "text", text: JSON.stringify(data) }],
          };
        }
        return {
          structuredContent: output.data,
          content: [
            { type: "text", text: output.summary },
            { type: "text", text: JSON.stringify(output.data) },
          ],
        };
      } catch (error) {
        return toolError(name, error, ctx.logger);
      }
    },
  );
}
