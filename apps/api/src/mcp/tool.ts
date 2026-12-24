import type {
  CallToolResult,
  ContentBlock,
  McpServer,
  StandardSchemaWithJSON,
  ToolAnnotations,
} from "@modelcontextprotocol/server";
import { ZodError, type z } from "zod";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import type { Logger } from "../logger";
import type { ServiceDeps } from "../services/deps";
import type { ScreenshotSettings } from "./screenshot";

export type McpOptions = {
  /** Hostnames the `Host` and `Origin` headers of an MCP request may name. */
  allowedHosts: string[];
  /** The renderer's address for sites; a site without a domain of its own answers on `<host label>.<host>`. */
  sitesBaseUrl: string;
  /** The screenshot service; `forge_screenshot_page` exists only when it is configured. */
  screenshot: ScreenshotSettings | null;
};

/** What every tool of one MCP request works with. */
export type ToolContext = {
  deps: ServiceDeps;
  principal: Principal;
  logger: Logger;
  options: McpOptions;
  /** Tools to leave out, since the client gets their functions in another way. */
  without?: ReadonlySet<string>;
};

/** A failure of something the tools call besides the services, such as the screenshot service. */
export class ToolFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown,
    /** What to do about it, where the code alone does not say. */
    readonly hint?: string,
  ) {
    super(message);
    this.name = "ToolFailure";
  }
}

export type ToolOutput =
  | { summary: string; data: Record<string, unknown> }
  | { summary: string; content: ContentBlock[]; data?: Record<string, unknown> };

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

/** What an agent should do about each refusal; joined to the error so it can correct itself. */
const hints: Partial<Record<string, string>> = {
  validation_failed:
    "Fix the arguments listed in details (path and message) and call the tool again. Send lists and objects as JSON values, not as strings holding JSON.",
  invalid_props:
    "Fix the props at each issue path. forge_get_section_type gives the JSON Schema and an example of a section type's props.",
  invalid_document:
    "The draft has issues: forge_validate_site lists them by page and section. Fix them, then publish again.",
  revision_conflict:
    "The content changed since you read it. Read it again (forge_get_page for a page, forge_get_site for the site, forge_get_custom_section for a custom section, forge_get_data_source for a data source), reapply your change and send details.currentRevision.",
  draft_changed:
    "The draft kept changing while it was being published. Call forge_publish_site again once the other changes are done.",
  invalid_custom_section:
    "Fix the source at each diagnostic's line and column (stage names the check that failed; forge_get_custom_section_guide explains them) and save again.",
  custom_section_in_use:
    "details.usages lists the sections that use it. Remove them with forge_remove_section first.",
  sandbox_not_configured:
    "This installation cannot compile or render custom sections. Build the content with built-in section types instead.",
  sandbox_busy: "The sandbox is busy. Wait details.retryAfterSeconds seconds and try again.",
  sandbox_unavailable: "The sandbox did not answer. Try again in a minute.",
  not_found:
    "Check the id. forge_list_sites lists your sites; forge_get_site lists a site's pages; the list tools give the other ids.",
  conflict: "Pick another slug or path, or change the existing one instead.",
  media_in_use:
    "details.usages lists where the media is used. Remove or replace those references first; a published snapshot keeps using it until the next publish.",
  url_not_allowed:
    "Only public http(s) addresses on port 80 or 443 can be fetched. For media, download the file yourself and send it with forge_upload_media instead.",
  fetch_failed:
    "The address did not deliver; details.reason says why (status, timeout, too_large, not_json, unreachable). Check the address; for media, upload the file with forge_upload_media instead.",
  unsupported_media_type:
    "The file is not an accepted image, document, video or audio file, or it is an SVG with scripts.",
  payload_too_large: "The file is over the limit in details.maxBytes; use a smaller version.",
  slot_taken:
    "The employee has another booking or time off then, or the arrival window is full. Pick a start from forge_list_booking_slots.",
  last_owner:
    "Every site keeps an owner. Give another member the owner role with forge_update_member_roles first, or invite one with forge_invite_member.",
  script_failed:
    "details.calls lists every call the script made. The changes among them stay: go on from there instead of running the same script again.",
  rate_limited: "Too many requests of this kind. Wait details.retryAfterSeconds seconds.",
  busy: "The screenshot service is busy. Wait details.retryAfterSeconds seconds and try again.",
  timeout: "The page took too long to capture. Try again, or capture with fullPage false.",
  navigation_failed:
    "The preview page did not load. Check that the page path exists (forge_get_site lists the paths).",
  image_too_large: "Capture with fullPage false, or capture the page in parts.",
  invalid_hostname:
    "details.reason says why. Send the hostname alone, such as www.bakeri.no: no https://, path, port, * or IP address. reserved names belong to Web Forge itself.",
};

/** Hints for refusals whose code is shared, by `<code>:<details.reason>`. */
const reasonHints: Partial<Record<string, string>> = {
  "conflict:hostname_taken":
    "Another site uses this hostname. Check the site and the hostname; never remove another site's domain to free it.",
  "conflict:email_taken":
    "details.customerId is the customer who has the e-mail address. Change that one with forge_save_customer, or leave the address out.",
  "conflict:status":
    "The booking's status (details.from) does not allow it. Declined and cancelled bookings are final: make a new one with forge_create_booking.",
  "conflict:service_gone":
    "The booking's service was deleted, so the booking cannot be moved. Cancel it and book another service.",
  "conflict:already_member":
    "The person already works on the site. Change their roles with forge_update_member_roles.",
  "conflict:site_not_archived":
    "Only an archived site can be restored or deleted. forge_archive_site takes a site offline.",
  "forbidden:not_author":
    "A key changes its own notes only, unless it has the scope workspace:admin. Add a note of your own instead.",
  "script_failed:result_too_large":
    "The changes the script made stay. Read again with forge_read and return less: count, filter, or pick the properties you need.",
  "script_failed:call_limit":
    "details.calls lists the calls made, and their changes stay. Go on with the rest in another script; list functions take a larger limit.",
  "conflict:storage_limit":
    "The workspace's media take all the space they may (details.maxBytes). Delete media no site uses with forge_delete_media, or ask the operator for more.",
  "conflict:domain_limit":
    "The site has the most domains it may have (details.max). Remove one with forge_remove_domain first.",
  "conflict:domain_not_active":
    "Only an active domain can be primary. forge_list_domains says what the domain still needs.",
};

const scopeHint = (scope: unknown) =>
  `The API key lacks the scope ${String(scope)}. Ask the operator for a key with it; retrying will not help.`;

const slugConflictHint =
  "Leave the slug out to get a free one, or pick another. Never change a site you did not create to free its slug.";

function hintFor(code: string, details: Record<string, unknown> | undefined) {
  if (code === "forbidden" && details?.reason === "missing_scope") return scopeHint(details.scope);
  if (code === "forbidden" && details?.reason === "site_archived")
    return "The site is archived and can only be read.";
  if (code === "conflict" && details?.field === "slug") return slugConflictHint;
  return reasonHints[`${code}:${String(details?.reason)}`] ?? hints[code];
}

/**
 * The first issue at each path. zod reports a length limit beside the type error when a
 * value of the wrong type has a length too (a string sent for a list), which misleads.
 */
function firstIssuePerPath(issues: ZodError["issues"]) {
  const seen = new Set<string>();
  return issues.filter((issue) => {
    const key = JSON.stringify(issue.path.map(String));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function errorBody(error: unknown, logger: Logger) {
  if (error instanceof AppError || error instanceof ToolFailure) {
    const hint =
      (error instanceof ToolFailure ? error.hint : undefined) ??
      hintFor(error.code, error.details as Record<string, unknown> | undefined);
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
      hint: hints.validation_failed,
    };
  logger.error({ err: error }, "MCP tool failed");
  return { code: "internal_error", message: "Something went wrong; try again later." };
}

/** A tool error result: `isError` with the JSON `{ code, message, details?, hint? }`. */
export function toolError(error: unknown, logger: Logger): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(errorBody(error, logger)) }],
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
  if (ctx.without?.has(name)) return;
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
        return toolError(error, ctx.logger);
      }
    },
  );
}
