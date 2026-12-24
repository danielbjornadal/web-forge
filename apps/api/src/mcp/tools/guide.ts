import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { authoringGuide, customSectionGuide } from "../guide";
import { annotations, defineTool, type ToolContext } from "../tool";

export function registerGuideTool(server: McpServer, ctx: ToolContext) {
  defineTool(
    server,
    ctx,
    "forge_get_guide",
    {
      title: "Read a guide",
      description:
        "How to build a site: the workflow for rebuilding a business's website, content, accessibility, image and SEO rules, and what not to do. Read it before building a site. topic custom-sections is how to write a section type of one site as TSX, for content no built-in type and variant can express: read it before saving one.",
      input: z.strictObject({
        topic: z.enum(["sites", "custom-sections"]).default("sites"),
      }),
      annotations: annotations.read,
    },
    async ({ topic }) => ({
      summary: "",
      content: [{ type: "text", text: topic === "sites" ? authoringGuide : customSectionGuide }],
    }),
  );
}
