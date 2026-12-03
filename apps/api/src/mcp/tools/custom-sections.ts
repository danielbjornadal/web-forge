import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  deleteCustomSection,
  getCustomSection,
  listCustomSections,
  saveCustomSection,
  saveCustomSectionInputSchema,
} from "../../services/custom-sections";
import { customSectionGuide } from "../guide";
import { siteId } from "../inputs";
import { annotations, defineTool, type ToolContext } from "../tool";

const slug = saveCustomSectionInputSchema.shape.slug.describe(
  "The custom section's slug; pages use it as the section type custom:<slug>.",
);

const customSectionOutput = z.looseObject({
  customSection: z.looseObject({ slug: z.string(), revision: z.number() }),
});

export function registerCustomSectionTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal } = ctx;

  defineTool(
    server,
    ctx,
    "forge_get_custom_section_guide",
    {
      title: "Read the custom section guide",
      description:
        "How to write a custom section: a section type of one site written as TSX, for content no built-in section type and variant can express. The source rules, the @forge/kit exports, styling, limits, what the diagnostics mean and a complete example. Read it before forge_save_custom_section.",
      input: z.strictObject({}),
      annotations: annotations.read,
    },
    async () => ({
      summary: "The Web Forge custom section guide",
      content: [{ type: "text", text: customSectionGuide }],
    }),
  );

  defineTool(
    server,
    ctx,
    "forge_list_custom_sections",
    {
      title: "List custom sections",
      description:
        "The site's custom section types with their fields, status and revision, without their source.",
      input: z.strictObject({ siteId }),
      output: z.looseObject({ customSections: z.array(z.looseObject({ slug: z.string() })) }),
      annotations: annotations.read,
    },
    async ({ siteId: site }) => {
      const customSections = await listCustomSections(deps, principal, site);
      return { summary: `${customSections.length} custom sections`, data: { customSections } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_get_custom_section",
    {
      title: "Get a custom section",
      description:
        "One custom section with its TSX source, fields, status, revision and the page sections that use it.",
      input: z.strictObject({ siteId, slug }),
      output: customSectionOutput,
      annotations: annotations.read,
    },
    async ({ siteId: site, slug: name }) => {
      const customSection = await getCustomSection(deps, principal, site, name);
      return {
        summary: `custom:${customSection.slug}, revision ${customSection.revision}, used by ${customSection.usages.length} sections`,
        data: { customSection },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_save_custom_section",
    {
      title: "Save a custom section",
      description:
        "Creates or replaces a custom section: compiles the TSX source against its fields and stores it. Follow forge_get_custom_section_guide. A source that does not compile is refused with invalid_custom_section and details.diagnostics ({ stage, message, line, column, code }): fix each and save again. Returns the generated Props type, the length of a test render, warnings (such as markup the sanitizer removed) and instanceIssues: placed sections whose props no longer fit the fields.",
      input: z.strictObject({
        siteId,
        slug,
        name: saveCustomSectionInputSchema.shape.name.describe(
          "The section type's name, shown to the site's editors.",
        ),
        fields: z
          .record(z.string(), z.unknown())
          .describe(
            "The field list: { fieldName: { kind, label, required?, … } } with the kinds text, richText, image, file, link, number, boolean, select, colour, list, group, collectionRef and dataRef.",
          ),
        source: saveCustomSectionInputSchema.shape.source.describe(
          "One TSX file whose default export is the component; it receives the ambient type Props.",
        ),
        dataSources: saveCustomSectionInputSchema.shape.dataSources.describe(
          "Slugs of the site's data sources the section reads with useData('<slug>'); its sections are rendered again as their values change. The test render uses their current values.",
        ),
        revision: saveCustomSectionInputSchema.shape.revision.describe(
          "The revision you replace, from forge_get_custom_section or the last save; leave it out to create the section.",
        ),
      }),
      output: customSectionOutput,
      annotations: annotations.update,
    },
    async ({ siteId: site, ...input }) => {
      const saved = await saveCustomSection(deps, principal, site, input);
      const { customSection, instanceIssues, warnings } = saved;
      return {
        summary: `Saved ${customSection.type} (revision ${customSection.revision}); the test render is ${saved.sampleHtmlLength} characters, with ${warnings.length} warnings${instanceIssues.length > 0 ? ` and ${instanceIssues.length} placed sections whose props no longer fit` : ""}.`,
        data: {
          customSection,
          propsType: saved.propsType,
          sampleHtmlLength: saved.sampleHtmlLength,
          warnings,
          instanceIssues,
        },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_delete_custom_section",
    {
      title: "Delete a custom section",
      description:
        "Deletes a custom section type. Refused with custom_section_in_use while pages use it; remove those sections first.",
      input: z.strictObject({ siteId, slug }),
      output: z.looseObject({ deleted: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site, slug: name }) => {
      await deleteCustomSection(deps, principal, site, name);
      return { summary: `Deleted custom:${name}.`, data: { deleted: name } };
    },
  );
}
