import {
  customSectionTypeSchema,
  defaultThemeTokens,
  isSectionType,
  type SectionType,
  sectionTypeNames,
  sectionTypes,
} from "@forge/schema";
import { templateSummaries, templates } from "@forge/sections";
import { z } from "zod";
import { AppError } from "../errors";
import { getCustomSection } from "../services/custom-sections";
import { type OperationContext, operation } from "./operation";
import { propsLegend, propsNotes, propsType } from "./props";
import { sectionExamples } from "./section-examples";

const placement = (type: SectionType) =>
  type === "header" || type === "footer" ? "site settings" : "page";

const requestedType = z
  .union([z.enum(sectionTypeNames), customSectionTypeSchema])
  .meta({ title: "SectionType" });

type SectionTypeLine = {
  type: string;
  description: string;
  placement: string;
  variants: string[];
};

type SectionTypeView = {
  type: string;
  description: string;
  placement: string;
  /** The first is the standard one. */
  variants: { id: string; description: string }[];
  props: string;
  notes: string[];
  /** Props to start from; absent for a custom section type. */
  example?: object;
};

async function describe(
  type: z.output<typeof requestedType>,
  site: string | undefined,
  { deps, principal }: OperationContext,
): Promise<SectionTypeView> {
  if (isSectionType(type)) {
    const { description, variants, fields } = sectionTypes[type];
    return {
      type,
      description,
      placement: placement(type),
      variants: variants.map(({ id, description: text }) => ({ id, description: text })),
      props: propsType(fields),
      notes: propsNotes(fields),
      example: sectionExamples[type],
    };
  }
  if (site === undefined)
    throw new AppError("validation_failed", "A custom section type needs the siteId", [
      { path: ["siteId"], message: "Required for custom:<slug>" },
    ]);
  const custom = await getCustomSection(deps, principal, site, type.slice("custom:".length));
  return {
    type,
    description: custom.name,
    placement: "page",
    variants: [],
    props: propsType(custom.fields),
    notes: propsNotes(custom.fields),
  };
}

/** What sites are built from: templates and section types. */
export const sectionTypeOperations = [
  operation({
    name: "listTemplates",
    route: null,
    agents: "read",
    description:
      "The templates a site can use, with what each suits and its default theme. Every template renders every section type, so switching later keeps all content.",
    input: z.strictObject({}),
    run: async () => ({
      templates: templateSummaries.map((template) => ({
        ...template,
        defaultTheme: templates[template.id]?.defaultTheme ?? null,
      })),
    }),
    example: {
      templates: [
        { id: "classic", name: "Classic", description: "Warm.", defaultTheme: defaultThemeTokens },
      ],
    },
  }),
  operation({
    name: "listSectionTypes",
    route: null,
    agents: "read",
    description:
      "Every built-in section type with what it is for and its variants. header and footer go in the site settings, every other type on pages.",
    input: z.strictObject({}),
    run: async (): Promise<{ sectionTypes: SectionTypeLine[] }> => ({
      sectionTypes: sectionTypeNames.map((type) => ({
        type,
        description: sectionTypes[type].description,
        placement: placement(type),
        variants: sectionTypes[type].variants.map(({ id }) => id),
      })),
    }),
    example: {
      sectionTypes: [
        {
          type: "hero",
          description: "The page's opening.",
          placement: "page",
          variants: ["centered"],
        },
      ],
    },
  }),
  operation({
    name: "getSectionTypes",
    route: null,
    agents: "read",
    description:
      "The props, variants (the first is the standard) and an example of section types: read every type a page needs in one call. props is a signature and legend explains it. A custom:<slug> type needs siteId.",
    input: z.strictObject({
      types: z.array(requestedType).min(1).max(30),
      siteId: z.string().optional(),
    }),
    run: async (ctx, input) => {
      const described: SectionTypeView[] = [];
      for (const type of new Set(input.types))
        described.push(await describe(type, input.siteId, ctx));
      return { legend: propsLegend, sectionTypes: described };
    },
    example: {
      legend: "…",
      sectionTypes: [
        {
          type: "hero",
          description: "The page's opening.",
          placement: "page",
          variants: [{ id: "centered", description: "Centred text." }],
          props: "{ heading(120), image?: Image }",
          notes: ["eyebrow: Short line above the heading."],
          example: {},
        },
      ],
    },
  }),
];
