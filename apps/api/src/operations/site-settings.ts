import {
  businessDetailsSchema,
  imageValueSchema,
  redirectSchema,
  sectionIdSchema,
  siteSettingsSchema,
  themeTokensSchema,
} from "@forge/schema";
import { z } from "zod";
import { sectionProps } from "./inputs";

const siteSection = (type: "header" | "footer", description: string) =>
  z
    .strictObject({
      id: sectionIdSchema.optional(),
      type: z.literal(type).default(type),
      variant: z.string().max(40).optional(),
      props: sectionProps,
    })
    .describe(description);

export const theme = themeTokensSchema.describe(
  "hex colours from the business's brand, readable (WCAG AA)",
);

/** The settings a site may have besides its name, template, main language and theme. */
export const settingFields = {
  business: businessDetailsSchema.describe(
    "contact, map, opening-hours and footer sections fall back to it",
  ),
  favicon: imageValueSchema.describe("a square PNG or SVG, 180 pixels or more; no .ico"),
  seo: siteSettingsSchema.shape.seo.unwrap().describe("titleTemplate such as '%s | Business name'"),
  redirects: z
    .array(redirectSchema)
    .max(1000)
    .describe("from each path of the old site to its new page"),
  files: siteSettingsSchema.shape.files
    .unwrap()
    .describe("media served byte for byte at a path such as /.well-known/security.txt"),
  header: siteSection("header", "on every page; forge_get_section_type gives its props"),
  footer: siteSection("footer", "on every page; forge_get_section_type gives its props"),
  languages: siteSettingsSchema.shape.languages
    .unwrap()
    .describe(
      "besides locale; live true shows one after the next publish. Translate with forge_set_translations",
    ),
};

/** What `updateSiteSettings` changes: each key replaces that whole setting. */
export const settingsChange = z
  .strictObject({
    name: siteSettingsSchema.shape.name,
    templateId: siteSettingsSchema.shape.templateId,
    locale: siteSettingsSchema.shape.locale,
    theme,
    ...(Object.fromEntries(
      Object.entries(settingFields).map(([key, schema]) => [key, schema.nullable()]),
    ) as { [K in keyof typeof settingFields]: z.ZodNullable<(typeof settingFields)[K]> }),
  })
  .partial();
