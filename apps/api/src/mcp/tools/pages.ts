import { pagePathSchema } from "@forge/schema";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { AppError } from "../../errors";
import {
  addSection,
  createPage,
  createPageInputSchema,
  deletePage,
  duplicateSection,
  getPage,
  listPages,
  moveSection,
  type PageView,
  removeSection,
  reorderPages,
  setPageSections,
  updatePage,
  updatePageInputSchema,
  updateSection,
} from "../../services/pages";
import { pageId, pageRevision, sectionId, sectionInput, sectionProps, siteId } from "../inputs";
import { annotations, defineTool, type ToolContext } from "../tool";
import { pageOutline } from "../views";

const pageOutput = z.looseObject({
  page: z.looseObject({ id: z.string(), path: z.string(), revision: z.number() }),
});

const sectionOutput = z.looseObject({
  sectionId: z.string(),
  page: z.looseObject({ id: z.string(), revision: z.number() }),
});

const pagePath = pagePathSchema.describe(
  "/ for the home page, otherwise lowercase words with hyphens in the site's language, such as /om-oss or /tjenester/klipp.",
);

export function registerPageTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal } = ctx;
  const changed = (page: PageView, summary: string, extra: Record<string, unknown> = {}) => ({
    summary: `${summary} Page ${page.path} is at revision ${page.revision}.`,
    data: { ...extra, page: pageOutline(page) },
  });

  defineTool(
    server,
    ctx,
    "forge_create_page",
    {
      title: "Create a page",
      description:
        "Creates a page, with its sections in the same call. Give a title and description for search results. Returns the page's id and revision.",
      input: z.strictObject({
        siteId,
        path: pagePath,
        title: createPageInputSchema.shape.title.describe(
          "The page title, shown in the browser tab and search results (about 60 characters at most).",
        ),
        description: createPageInputSchema.shape.description.describe(
          "The search result description (about 155 characters at most).",
        ),
        noindex: createPageInputSchema.shape.noindex.describe(
          "true keeps the page out of search engines.",
        ),
        sections: z
          .array(sectionInput)
          .max(100)
          .default([])
          .describe("The page's sections in order."),
        position: createPageInputSchema.shape.position.describe(
          "Where the page goes in the site's page order; at the end when absent.",
        ),
      }),
      output: pageOutput,
      annotations: annotations.create,
    },
    async ({ siteId: site, ...input }) => {
      const page = await createPage(deps, principal, site, input);
      return changed(
        page,
        `Created page ${page.path} (${page.id}) with ${page.sections.length} sections.`,
      );
    },
  );

  defineTool(
    server,
    ctx,
    "forge_get_page",
    {
      title: "Get a page",
      description:
        "A page with its revision and every section's id, type, variant and props. Name the page by pageId or by path.",
      input: z
        .strictObject({ siteId, pageId: pageId.optional(), path: pagePath.optional() })
        .refine((d) => (d.pageId === undefined) !== (d.path === undefined), {
          message: "Send pageId or path",
        }),
      output: pageOutput,
      annotations: annotations.read,
    },
    async ({ siteId: site, pageId: id, path }) => {
      let target = id;
      if (target === undefined) {
        const match = (await listPages(deps, principal, site)).find((p) => p.path === path);
        if (!match) throw new AppError("not_found", `The site has no page at ${path}`);
        target = match.id;
      }
      const page = await getPage(deps, principal, site, target);
      return {
        summary: `Page ${page.path} (${page.title}): ${page.sections.length} sections, revision ${page.revision}.`,
        data: { page },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_update_page",
    {
      title: "Update a page",
      description:
        "Changes a page's path, title, description or noindex; null removes description or noindex. The home page keeps the path /. Sections change with the section tools.",
      input: z.strictObject({
        siteId,
        pageId,
        revision: pageRevision,
        path: pagePath.optional(),
        title: updatePageInputSchema.shape.title,
        description: updatePageInputSchema.shape.description,
        noindex: updatePageInputSchema.shape.noindex,
      }),
      output: pageOutput,
      annotations: annotations.update,
    },
    async ({ siteId: site, pageId: id, ...input }) => {
      const page = await updatePage(deps, principal, site, id, input);
      return changed(page, "Updated the page.");
    },
  );

  defineTool(
    server,
    ctx,
    "forge_delete_page",
    {
      title: "Delete a page",
      description:
        "Deletes a page and its sections. The home page cannot be deleted. Links to the page from other pages become issues that block publishing; add a redirect from its path if it was published.",
      input: z.strictObject({ siteId, pageId }),
      output: z.looseObject({ deleted: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site, pageId: id }) => {
      await deletePage(deps, principal, site, id);
      return { summary: `Deleted page ${id}.`, data: { deleted: id } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_reorder_pages",
    {
      title: "Reorder pages",
      description: "Sets the order of the site's pages. List every page id of the site once.",
      input: z.strictObject({
        siteId,
        pageIds: z.array(z.string()).min(1).max(500).describe("Every page id, in the new order."),
      }),
      output: z.looseObject({ pages: z.array(z.looseObject({ id: z.string() })) }),
      annotations: annotations.update,
    },
    async ({ siteId: site, pageIds }) => {
      const pages = await reorderPages(deps, principal, site, { pageIds });
      return {
        summary: `Pages in order: ${pages.map((p) => p.path).join(", ")}.`,
        data: { pages: pages.map(pageOutline) },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_set_page_sections",
    {
      title: "Set a page's sections",
      description:
        "Replaces a page's whole section list in one call: the way to build a page. Every section is validated; issues name the section's index (sections.<index>.props…). A section may carry the id of a section the page has, to keep it; the others get new ids.",
      input: z.strictObject({
        siteId,
        pageId,
        revision: pageRevision,
        sections: z
          .array(
            sectionInput.extend({
              id: z.string().optional().describe("Keeps this existing section id."),
            }),
          )
          .max(100)
          .describe("The page's sections in order."),
      }),
      output: z.looseObject({
        sectionIds: z.array(z.string()),
        page: z.looseObject({ revision: z.number() }),
      }),
      annotations: { ...annotations.remove, idempotentHint: false },
    },
    async ({ siteId: site, pageId: id, ...input }) => {
      const { page, sectionIds } = await setPageSections(deps, principal, site, id, input);
      return changed(page, `Set ${sectionIds.length} sections.`, { sectionIds });
    },
  );

  defineTool(
    server,
    ctx,
    "forge_add_section",
    {
      title: "Add a section",
      description:
        "Adds one section to a page, at index or at the end. To build a whole page, forge_set_page_sections is one call.",
      input: z.strictObject({
        siteId,
        pageId,
        revision: pageRevision,
        index: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("0 puts it first; at the end when absent."),
        section: sectionInput,
      }),
      output: sectionOutput,
      annotations: annotations.create,
    },
    async ({ siteId: site, pageId: id, ...input }) => {
      const { page, sectionId: added } = await addSection(deps, principal, site, id, input);
      return changed(page, `Added section ${added}.`, { sectionId: added });
    },
  );

  defineTool(
    server,
    ctx,
    "forge_update_section",
    {
      title: "Update a section",
      description:
        "Changes a section's props, its variant or both; the result is validated against the section type. mode merge (the default) replaces only the top-level props you send (null removes one); mode replace sets all props.",
      input: z
        .strictObject({
          siteId,
          pageId,
          sectionId,
          revision: pageRevision,
          props: sectionProps.optional(),
          mode: z.enum(["merge", "replace"]).default("merge"),
          variant: z
            .string()
            .max(40)
            .nullable()
            .optional()
            .describe("A variant of the type; null returns to the type's default."),
        })
        .refine((d) => d.props !== undefined || d.variant !== undefined, {
          message: "Send props, variant or both",
        }),
      output: sectionOutput,
      annotations: annotations.update,
    },
    async ({ siteId: site, pageId: id, sectionId: section, ...input }) => {
      const { page } = await updateSection(deps, principal, site, id, section, input);
      return changed(page, `Updated section ${section}.`, { sectionId: section });
    },
  );

  defineTool(
    server,
    ctx,
    "forge_move_section",
    {
      title: "Move a section",
      description: "Moves a section to another position on its page.",
      input: z.strictObject({
        siteId,
        pageId,
        sectionId,
        revision: pageRevision,
        toIndex: z
          .number()
          .int()
          .nonnegative()
          .describe("The section's index after the move; 0 is first."),
      }),
      output: sectionOutput,
      annotations: annotations.update,
    },
    async ({ siteId: site, pageId: id, sectionId: section, ...input }) => {
      const { page } = await moveSection(deps, principal, site, id, section, input);
      return changed(page, `Moved section ${section}.`, { sectionId: section });
    },
  );

  defineTool(
    server,
    ctx,
    "forge_duplicate_section",
    {
      title: "Duplicate a section",
      description: "Copies a section, with a new id, to just after it. Returns the copy's id.",
      input: z.strictObject({ siteId, pageId, sectionId, revision: pageRevision }),
      output: sectionOutput,
      annotations: annotations.create,
    },
    async ({ siteId: site, pageId: id, sectionId: section, revision }) => {
      const { page, sectionId: copy } = await duplicateSection(deps, principal, site, id, section, {
        revision,
      });
      return changed(page, `Copied section ${section} to ${copy}.`, { sectionId: copy });
    },
  );

  defineTool(
    server,
    ctx,
    "forge_remove_section",
    {
      title: "Remove a section",
      description: "Removes a section from its page.",
      input: z.strictObject({ siteId, pageId, sectionId, revision: pageRevision }),
      output: sectionOutput,
      annotations: annotations.remove,
    },
    async ({ siteId: site, pageId: id, sectionId: section, revision }) => {
      const { page } = await removeSection(deps, principal, site, id, section, { revision });
      return changed(page, `Removed section ${section}.`, { sectionId: section });
    },
  );
}
