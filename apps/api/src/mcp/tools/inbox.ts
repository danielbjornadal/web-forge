import { submissionStatuses } from "@forge/db";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  deleteSubmission,
  getSubmission,
  listSubmissions,
  updateSubmission,
} from "../../services/forms/inbox";
import { paging, siteId, visitorText } from "../inputs";
import { annotations, defineTool, type ToolContext } from "../tool";
import { osloTime } from "../views";

const messageId = z.string().describe("The message's id; forge_list_messages lists them.");

const messageOutput = z.looseObject({
  message: z.looseObject({ id: z.string(), status: z.string() }),
});

/** The inbox of a site's contact forms. */
export function registerInboxTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal } = ctx;

  defineTool(
    server,
    ctx,
    "forge_list_messages",
    {
      title: "List contact form messages",
      description: `The messages sent with the site's contact forms, newest first: what the visitor filled in (data), the page, the status (new, read or spam) and whether it was e-mailed to the business (mailStatus). ${visitorText} Needs sites:write.`,
      input: z.strictObject({
        siteId,
        status: z.enum(submissionStatuses).optional().describe("Only messages with this status."),
        ...paging(200, 50),
      }),
      output: z.looseObject({
        messages: z.array(z.looseObject({ id: z.string() })),
        total: z.number(),
      }),
      annotations: annotations.read,
    },
    async ({ siteId: site, ...query }) => {
      const { items, total } = await listSubmissions(deps, principal, site, query);
      return {
        summary: `${items.length} of ${total} messages`,
        data: { messages: items, total },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_get_message",
    {
      title: "Get a contact form message",
      description: `One contact form message. Reading it leaves its status as it is; mark it read with forge_update_message. ${visitorText} Needs sites:write.`,
      input: z.strictObject({ siteId, messageId }),
      output: messageOutput,
      annotations: annotations.read,
    },
    async ({ siteId: site, messageId: id }) => {
      const message = await getSubmission(deps, principal, site, id);
      return {
        summary: `Message ${message.id} from ${message.pagePath}, ${osloTime(message.createdAt)}, ${message.status}.`,
        data: { message },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_update_message",
    {
      title: "Mark a contact form message",
      description: "Marks a contact form message new, read or spam. Needs sites:write.",
      input: z.strictObject({ siteId, messageId, status: z.enum(submissionStatuses) }),
      output: messageOutput,
      annotations: annotations.update,
    },
    async ({ siteId: site, messageId: id, status }) => {
      const message = await updateSubmission(deps, principal, site, id, { status });
      return { summary: `Marked message ${message.id} ${message.status}.`, data: { message } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_delete_message",
    {
      title: "Delete a contact form message",
      description: "Deletes a contact form message for good. Needs sites:write.",
      input: z.strictObject({ siteId, messageId }),
      output: z.looseObject({ deleted: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site, messageId: id }) => {
      await deleteSubmission(deps, principal, site, id);
      return { summary: `Deleted message ${id}.`, data: { deleted: id } };
    },
  );
}
