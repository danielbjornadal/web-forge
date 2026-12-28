import { z } from "zod";
import {
  type CustomSectionSummary,
  deleteCustomSection,
  getCustomSection,
  listCustomSections,
  saveCustomSection,
  saveCustomSectionInputSchema,
} from "../services/custom-sections";
import { fields } from "./collections";
import { siteId } from "./inputs";
import { operation, removal } from "./operation";

const customSections = "/sites/:siteId/custom-sections" as const;

const { shape } = saveCustomSectionInputSchema;
const slug = shape.slug.describe("pages use it as the type custom:<slug>");

const summary: CustomSectionSummary = {
  id: "1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9",
  slug: "tavle",
  type: "custom:tavle",
  name: "Tavle",
  fields: {},
  dataSources: ["bookings"],
  status: "ready",
  revision: 2,
  createdAt: "2030-01-05T09:00:00.000Z",
  updatedAt: "2030-01-05T09:00:00.000Z",
};

/** Section types written as code for one site. */
export const customSectionOperations = [
  operation({
    name: "listCustomSections",
    route: `GET ${customSections}`,
    agents: "read",
    description: "The site's custom section types, without their source. Needs sites:read.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => ({
      customSections: await listCustomSections(deps, principal, input.siteId),
    }),
    example: { customSections: [summary] },
  }),
  operation({
    name: "getCustomSection",
    route: `GET ${customSections}/:slug`,
    agents: "read",
    description:
      "A custom section type with its TSX source and the page sections that use it. Needs sites:read.",
    input: z.strictObject({ siteId, slug }),
    run: async ({ deps, principal }, input) => ({
      customSection: await getCustomSection(deps, principal, input.siteId, input.slug),
    }),
    example: {
      customSection: {
        ...summary,
        source: "export default function Tavle(…) {…}",
        usages: [{ pageId: "c1d8f7f6-…", pagePath: "/", sectionId: "tavle" }],
      },
    },
  }),
  operation({
    name: "saveCustomSection",
    route: `PUT ${customSections}/:slug`,
    agents: "write",
    module: "customSections",
    status: ({ customSection }: { customSection: CustomSectionSummary }) =>
      customSection.revision === 1 ? 201 : 200,
    description:
      "Creates or replaces a custom section type: compiles the source and stores it. Read forge_get_guide with topic custom-sections first. revision is the one you replace, absent when creating. A source that does not compile is refused with invalid_custom_section and details.diagnostics. Answers the generated Props type, warnings, and placed sections whose props no longer fit (instanceIssues). Needs sites:write.",
    input: z.strictObject({
      siteId,
      slug,
      name: shape.name,
      fields,
      source: shape.source.describe("one TSX file whose default export is the component"),
      dataSources: shape.dataSources.describe("slugs of the data sources it reads"),
      revision: shape.revision,
    }),
    run: ({ deps, principal }, { siteId: site, ...input }) =>
      saveCustomSection(deps, principal, site, input),
    example: {
      customSection: summary,
      propsType: "type Props = {…}",
      sampleHtmlLength: 812,
      warnings: [{ stage: "render", message: "The sanitizer removed style" }],
      instanceIssues: [],
    },
  }),
  removal({
    name: "deleteCustomSection",
    route: `DELETE ${customSections}/:slug`,
    description:
      "Deletes a custom section type. Refused with custom_section_in_use while pages use it. Needs sites:write.",
    input: z.strictObject({ siteId, slug }),
    run: ({ deps, principal }, input) =>
      deleteCustomSection(deps, principal, input.siteId, input.slug),
  }),
];
