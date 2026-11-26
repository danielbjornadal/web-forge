import { z } from "zod";
import { newSectionSchema } from "../services/content-rules";

/** Argument schemas the tools share, with the descriptions agents read in `tools/list`. */

export const siteId = z
  .string()
  .describe("The site's id, from forge_create_site or forge_list_sites.");

export const pageId = z.string().describe("The page's id; forge_get_site lists every page's id.");

export const pageRevision = z
  .number()
  .int()
  .positive()
  .describe(
    "The page's revision as you last read or received it. When the page changed since, the call is refused with revision_conflict and details.currentRevision.",
  );

export const sectionId = z.string().describe("The section's id; forge_get_page lists them.");

export const collectionId = z
  .string()
  .describe("The collection's id; forge_list_collections lists them.");

export const itemId = z.string().describe("The item's id; forge_list_items lists them.");

export const mediaId = z.string().describe("The media item's id; forge_list_media lists them.");

export const sectionProps = z
  .record(z.string(), z.unknown())
  .describe(
    "Props for the section type, validated against it. forge_get_section_type gives the JSON Schema of a type's props and an example. Images are { mediaId, alt }, links { type: 'page', pageId, label } or { type: 'url', href, label }.",
  );

/** A section as an agent sends it: type, optional variant, props. */
export const sectionInput = z.strictObject({
  type: newSectionSchema.shape.type.describe(
    "A built-in section type (forge_list_section_types) or custom:<slug>.",
  ),
  variant: newSectionSchema.shape.variant.describe(
    "One of the type's variants; the type's first variant when absent.",
  ),
  props: sectionProps.default({}),
});
