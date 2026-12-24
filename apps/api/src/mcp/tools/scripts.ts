import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  type CallRecord,
  countCalls,
  runScript,
  SCRIPT_CALLS,
  SCRIPT_COMPUTE_MS,
  SCRIPT_RESULT_CHARS,
  SCRIPT_SOURCE_CHARS,
  SCRIPT_TOTAL_MS,
  type ScriptAccess,
  scriptFunctions,
} from "../../operations/scripts";
import { visitorText } from "../inputs";
import { annotations, defineTool, type ToolContext, ToolFailure } from "../tool";

/** The tools whose functions scripts call instead. */
export const toolsScriptsReplace: ReadonlySet<string> = new Set([
  "forge_list_messages",
  "forge_get_message",
  "forge_update_message",
  "forge_list_customers",
  "forge_get_customer",
  "forge_list_customer_labels",
  "forge_save_customer",
  "forge_save_customer_note",
]);

export const scriptInstructions =
  "Contact form messages and customers are read and changed with code: find the functions with forge_search and call them in a script with forge_read or forge_write. Deleting them, exporting customers and everything else has tools of its own.";

const howTo = `The script is an async arrow function, and what it returns is the answer: async () => { const { items } = await forge.listMessages({ siteId, status: "new" }); return items.length; }. forge.<name>(input) takes one object and answers a promise; forge_search gives the names, the input and an example of each answer. A refused call throws an Error with code, message and details. It is plain JavaScript without network, modules, timers or Intl, and console prints nothing. Return only what you need, at most ${SCRIPT_RESULT_CHARS / 1000} 000 characters. A script runs for at most ${SCRIPT_TOTAL_MS / 1000} seconds, ${SCRIPT_COMPUTE_MS / 1000} of them computing, and makes at most ${SCRIPT_CALLS} calls.`;

const scriptInput = z.strictObject({
  code: z
    .string()
    .min(1)
    .max(SCRIPT_SOURCE_CHARS)
    .describe("An async arrow function in JavaScript: async () => { … }"),
});

const scriptOutput = z.looseObject({
  result: z.unknown(),
  calls: z.record(z.string(), z.number()),
});

type Described = { name: string; access: ScriptAccess; description: string };

const all: (Described & { input: unknown; example: unknown })[] = [...scriptFunctions.values()].map(
  ({ name, agents, description, input, example }) => {
    const { $schema: _, ...schema } = z.toJSONSchema(input, {
      io: "input",
      unrepresentable: "any",
    });
    return { name, access: agents, description, input: schema, example };
  },
);

/** The functions whose name or description holds a word of the query, those with most words first. */
function search(query: string) {
  const words: string[] = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const named = all.filter((entry) => words.includes(entry.name.toLowerCase()));
  if (named.length > 0) return named;
  return all
    .map((entry) => {
      const text = `${entry.name} ${entry.description}`.toLowerCase();
      return { entry, hits: words.filter((word) => text.includes(word)).length };
    })
    .filter(({ hits }) => hits > 0)
    .toSorted((a, b) => b.hits - a.hits)
    .map(({ entry }) => entry);
}

/** Runs a script and answers its result, or a failure with every call it made. */
async function answerScript(ctx: ToolContext, access: ScriptAccess, code: string) {
  const outcome = await runScript(ctx, access, code);
  const refused = outcome.calls.filter((call) => !call.ok);
  if (!outcome.ok)
    throw new ToolFailure("script_failed", outcome.message, {
      reason: outcome.reason,
      calls: outcome.calls.map(briefly),
    });
  return {
    summary: `${outcome.calls.length} calls${refused.length > 0 ? `, ${refused.length} refused` : ""}.`,
    data: {
      result: outcome.result,
      calls: countCalls(outcome.calls),
      ...(refused.length > 0 && { refused: refused.map(briefly) }),
    },
  };
}

/** A call without the details of its refusal. */
const briefly = ({ error, ...call }: CallRecord) => ({
  ...call,
  ...(error && { error: `${error.code}: ${error.message}` }),
});

export function registerScriptTools(server: McpServer, ctx: ToolContext) {
  defineTool(
    server,
    ctx,
    "forge_search",
    {
      title: "Find functions for scripts",
      description:
        "The functions that scripts call as forge.<name>(input): with a query, those whose name or description holds one of its words, or the ones it names, each with the JSON Schema of its input, an example of its answer and access, read (forge_read and forge_write) or write (forge_write only). Without a query, all of them with name, access and description.",
      input: z.strictObject({
        query: z
          .string()
          .max(300)
          .optional()
          .describe("Words such as message or customer note, or names such as updateMessage."),
      }),
      output: z.looseObject({ functions: z.array(z.looseObject({ name: z.string() })) }),
      annotations: annotations.read,
    },
    async ({ query }) => {
      const found = query ? search(query) : [];
      if (found.length > 0)
        return { summary: `${found.length} functions`, data: { functions: found } };
      const functions = all.map(({ name, access, description }) => ({ name, access, description }));
      return {
        summary: query
          ? `Nothing matches the query; these are all ${functions.length} functions.`
          : `${functions.length} functions; search for one to see its input and answer.`,
        data: { functions },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_read",
    {
      title: "Read with a script",
      description: `Runs a script that reads, with the functions whose access is read; any other is refused. ${howTo} ${visitorText}`,
      input: scriptInput,
      output: scriptOutput,
      annotations: annotations.read,
    },
    ({ code }) => answerScript(ctx, "read", code),
  );

  defineTool(
    server,
    ctx,
    "forge_write",
    {
      title: "Change data with a script",
      description: `Runs a script that may change data, with every function forge_search lists. Changes made before a script fails stay, and the error lists every call made. ${howTo} ${visitorText}`,
      input: scriptInput,
      output: scriptOutput,
      annotations: { ...annotations.create, destructiveHint: true },
    },
    ({ code }) => answerScript(ctx, "write", code),
  );
}
