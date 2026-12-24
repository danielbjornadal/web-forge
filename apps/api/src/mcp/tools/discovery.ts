import {
  customSectionTypeSchema,
  fieldsJsonSchema,
  isSectionType,
  type SectionType,
  sectionTypeNames,
  sectionTypes,
} from "@forge/schema";
import { templateSummaries, templates } from "@forge/sections";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { AppError } from "../../errors";
import { getCustomSection } from "../../services/custom-sections";
import { sectionExamples } from "../examples";
import { authoringGuide, customSectionGuide } from "../guide";
import { siteId } from "../inputs";
import { annotations, defineTool, type ToolContext } from "../tool";

const placement = (type: SectionType) =>
  type === "header" || type === "footer" ? "site settings" : "page";

const requestedType = z.union([z.enum(sectionTypeNames), customSectionTypeSchema]);

type RequestedType = z.output<typeof requestedType>;

export function registerDiscoveryTools(server: McpServer, ctx: ToolContext) {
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
        "Every built-in section type with what it is for and its variants. header and footer belong in the site settings; every other type goes on pages. Call forge_get_section_type for a type's props. A site's own custom section types are listed by forge_list_custom_sections.",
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

  /** One type in full, with a summary line. */
  const describeType = async (type: RequestedType, site: string | undefined) => {
    if (!isSectionType(type)) {
      if (site === undefined)
        throw new AppError("validation_failed", "A custom section type needs the siteId", [
          { path: ["siteId"], message: "Required for custom:<slug>" },
        ]);
      const custom = await getCustomSection(
        ctx.deps,
        ctx.principal,
        site,
        type.slice("custom:".length),
      );
      return {
        summary: `${custom.name} (${type}), revision ${custom.revision}`,
        data: {
          type,
          label: custom.name,
          placement: "page",
          variants: [],
          propsSchema: fieldsJsonSchema(custom.fields),
        },
      };
    }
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
  };

  const typeOutput = z.looseObject({
    type: z.string(),
    propsSchema: z.record(z.string(), z.unknown()),
  });

  defineTool(
    server,
    ctx,
    "forge_get_section_type",
    {
      title: "Get section types",
      description:
        "Section types in full: their variants, the JSON Schema of their props (field limits, required fields, defaults) and, for built-in types, an example props object. Send type for one, or types for several at once (the answer is { sectionTypes: [...] }); read every type a page needs in one call. MEDIA_ID and PAGE_ID in the examples stand for ids from forge_import_media and forge_get_site. For a custom section type custom:<slug>, pass the siteId too.",
      input: z
        .strictObject({
          type: requestedType
            .optional()
            .describe("A type from forge_list_section_types, or custom:<slug> of the site."),
          types: z
            .array(requestedType)
            .min(1)
            .max(sectionTypeNames.length)
            .optional()
            .describe(
              "Several types from forge_list_section_types or custom:<slug> of the site, instead of type.",
            ),
          siteId: siteId
            .optional()
            .describe("The site of a custom:<slug> type; not needed for built-in types."),
        })
        .refine((d) => (d.type === undefined) !== (d.types === undefined), {
          message: "Send type or types",
        }),
      output: typeOutput.partial().extend({ sectionTypes: z.array(typeOutput).optional() }),
      annotations: annotations.read,
    },
    async ({ type, types, siteId: site }) => {
      if (type !== undefined) return describeType(type, site);
      const described = [];
      for (const requested of new Set(types)) described.push(await describeType(requested, site));
      return {
        summary: described.map((d) => d.summary).join("; "),
        data: { sectionTypes: described.map((d) => d.data) },
      };
    },
  );
}
