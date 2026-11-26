import { fieldsJsonSchema, type SectionType, sectionTypeNames, sectionTypes } from "@forge/schema";
import { templateSummaries, templates } from "@forge/sections";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { sectionExamples } from "../examples";
import { authoringGuide } from "../guide";
import { annotations, defineTool, type ToolContext } from "../tool";

const placement = (type: SectionType) =>
  type === "header" || type === "footer" ? "site settings" : "page";

export function registerDiscoveryTools(server: McpServer, ctx: ToolContext) {
  defineTool(
    server,
    ctx,
    "forge_get_guide",
    {
      title: "Read the authoring guide",
      description:
        "The authoring guide: the workflow for rebuilding a business's website, content, accessibility, image and SEO rules, and what not to do. Read it before building a site.",
      input: z.strictObject({}),
      annotations: annotations.read,
    },
    async () => ({
      summary: "The Web Forge authoring guide",
      content: [{ type: "text", text: authoringGuide }],
    }),
  );

  defineTool(
    server,
    ctx,
    "forge_list_templates",
    {
      title: "List templates",
      description:
        "The templates a site can use, with what each suits and its default theme. Every template renders every section type, so switching template later keeps all content.",
      input: z.strictObject({}),
      output: z.looseObject({
        templates: z.array(
          z.looseObject({ id: z.string(), name: z.string(), description: z.string() }),
        ),
      }),
      annotations: annotations.read,
    },
    async () => ({
      summary: `${templateSummaries.length} templates: ${templateSummaries.map((t) => t.id).join(", ")}`,
      data: {
        templates: templateSummaries.map((t) => ({
          ...t,
          defaultTheme: templates[t.id]?.defaultTheme,
        })),
      },
    }),
  );

  defineTool(
    server,
    ctx,
    "forge_list_section_types",
    {
      title: "List section types",
      description:
        "Every built-in section type with what it is for and its variants. header and footer belong in the site settings; every other type goes on pages. Call forge_get_section_type for a type's props.",
      input: z.strictObject({}),
      output: z.looseObject({
        sectionTypes: z.array(
          z.looseObject({ type: z.string(), label: z.string(), description: z.string() }),
        ),
      }),
      annotations: annotations.read,
    },
    async () => ({
      summary: `${sectionTypeNames.length} section types`,
      data: {
        sectionTypes: sectionTypeNames.map((type) => ({
          type,
          label: sectionTypes[type].label,
          description: sectionTypes[type].description,
          placement: placement(type),
          variants: sectionTypes[type].variants.map((v) => ({
            id: v.id,
            description: v.description,
          })),
        })),
      },
    }),
  );

  defineTool(
    server,
    ctx,
    "forge_get_section_type",
    {
      title: "Get a section type",
      description:
        "One section type in full: its variants, the JSON Schema of its props (field limits, required fields, defaults) and an example props object. MEDIA_ID and PAGE_ID in the example stand for ids from forge_import_media and forge_get_site.",
      input: z.strictObject({
        type: z.enum(sectionTypeNames).describe("A type from forge_list_section_types."),
      }),
      output: z.looseObject({
        type: z.string(),
        propsSchema: z.record(z.string(), z.unknown()),
        example: z.record(z.string(), z.unknown()),
      }),
      annotations: annotations.read,
    },
    async ({ type }) => {
      const definition = sectionTypes[type];
      return {
        summary: `${definition.label} (${type}): ${definition.variants.length} variants`,
        data: {
          type,
          label: definition.label,
          description: definition.description,
          placement: placement(type),
          variants: definition.variants,
          propsSchema: fieldsJsonSchema(definition.fields),
          example: sectionExamples[type],
        },
      };
    },
  );
}
