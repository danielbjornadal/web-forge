import { pagePathSchema } from "@forge/schema";
import { z } from "zod";
import { newSectionSchema } from "../services/content-rules";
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
} from "../services/pages";
import { sectionProps, siteId } from "./inputs";
import { operation, removal } from "./operation";
import { pageOutline } from "./views";

const pages = "/sites/:siteId/pages" as const;
const sections = `${pages}/:pageId/sections` as const;

const pageId = z.string().describe("from getSite");
const sectionId = z.string().describe("from getPage");
const revision = z.number().int().positive().describe("the page's, as you last read or got it");
const path = pagePathSchema.describe("/ or lowercase words with hyphens, such as /om-oss");

const section = z.strictObject({
  type: newSectionSchema.shape.type.meta({
    title: "SectionType",
    description: "from listSectionTypes, or custom:<slug>",
  }),
  variant: newSectionSchema.shape.variant,
  props: sectionProps.default({}),
});

const outlined = ({ page }: { page: PageView }) => ({ page: pageOutline(page) });
const changed = ({ page, sectionId: id }: { page: PageView; sectionId: string }) => ({
  sectionId: id,
  page: pageOutline(page),
});

const outline = {
  id: "c1d8f7f6-31a7-4a57-8f7f-6f0a4b6a9d01",
  path: "/om-oss",
  title: "Om oss",
  description: "Hvem vi er.",
  position: 1,
  revision: 4,
  sections: [{ id: "hero", type: "hero", variant: "centered" }],
};

/** The pages of a site's draft and the sections on them. */
export const pageOperations = [
  operation({
    name: "listPages",
    route: `GET ${pages}`,
    agents: "read",
    description:
      "The draft's pages in order, each with the outline of its sections. Needs sites:read.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => ({
      pages: await listPages(deps, principal, input.siteId),
    }),
    answer: (listed) => ({ pages: listed.pages.map(pageOutline) }),
    example: { pages: [outline] },
  }),
  operation({
    name: "createPage",
    route: `POST ${pages}`,
    agents: "write",
    module: null,
    status: 201,
    description:
      "Creates a page with its sections, last when position is absent. title (about 60 characters) and description (about 155) show in search results. getSectionTypes gives the props of a type. Needs sites:write.",
    input: z.strictObject({
      siteId,
      path,
      title: createPageInputSchema.shape.title,
      description: createPageInputSchema.shape.description,
      noindex: createPageInputSchema.shape.noindex,
      sections: z.array(section).max(100).default([]),
      position: createPageInputSchema.shape.position,
    }),
    run: async ({ deps, principal }, { siteId: site, ...input }) => ({
      page: await createPage(deps, principal, site, input),
    }),
    answer: outlined,
    example: { page: outline },
  }),
  operation({
    name: "reorderPages",
    route: `POST ${pages}/reorder`,
    agents: "write",
    module: null,
    description: "Sets the order of the pages: every page id of the site once. Needs sites:write.",
    input: z.strictObject({ siteId, pageIds: z.array(z.string()).min(1).max(500) }),
    run: async ({ deps, principal }, { siteId: site, ...input }) => ({
      pages: await reorderPages(deps, principal, site, input),
    }),
    answer: (ordered) => ({ pages: ordered.pages.map(pageOutline) }),
    example: { pages: [outline] },
  }),
  operation({
    name: "getPage",
    route: `GET ${pages}/:pageId`,
    agents: "read",
    description: "A page with every section's props, and its revision. Needs sites:read.",
    input: z.strictObject({ siteId, pageId }),
    run: async ({ deps, principal }, input) => ({
      page: await getPage(deps, principal, input.siteId, input.pageId),
    }),
    example: {
      page: {
        ...outline,
        sections: [{ id: "hero", type: "hero", variant: "centered", props: {} }],
        updatedAt: "2030-01-05T09:00:00.000Z",
      },
    },
  }),
  operation({
    name: "updatePage",
    route: `PATCH ${pages}/:pageId`,
    agents: "write",
    module: null,
    description:
      "Changes a page's path, title, description or noindex; null removes the last two. The home page keeps /. Add a redirect from a published page's old path. Needs sites:write.",
    input: z.strictObject({
      siteId,
      pageId,
      revision,
      path: path.optional(),
      title: updatePageInputSchema.shape.title,
      description: updatePageInputSchema.shape.description,
      noindex: updatePageInputSchema.shape.noindex,
    }),
    run: async ({ deps, principal }, { siteId: site, pageId: id, ...input }) => ({
      page: await updatePage(deps, principal, site, id, input),
    }),
    answer: outlined,
    example: { page: outline },
  }),
  removal({
    name: "deletePage",
    route: `DELETE ${pages}/:pageId`,
    description:
      "Deletes a page of the draft with its sections; not the home page. Links to it become issues that block publishing. Add a redirect from its path when it was published. Needs sites:write.",
    input: z.strictObject({ siteId, pageId }),
    run: ({ deps, principal }, input) => deletePage(deps, principal, input.siteId, input.pageId),
  }),
  operation({
    name: "setPageSections",
    route: null,
    agents: "write",
    module: null,
    description:
      "Replaces a page's whole section list in one call: the way to build a page. A section with the id of one the page has keeps it. Needs sites:write.",
    input: z.strictObject({
      siteId,
      pageId,
      revision,
      sections: z.array(section.extend({ id: z.string().optional() })).max(100),
    }),
    run: ({ deps, principal }, { siteId: site, pageId: id, ...input }) =>
      setPageSections(deps, principal, site, id, input),
    answer: ({ page, sectionIds }) => ({ sectionIds, page: pageOutline(page) }),
    example: { sectionIds: ["hero"], page: outline },
  }),
  operation({
    name: "addSection",
    route: `POST ${sections}`,
    agents: "write",
    module: null,
    status: 201,
    description:
      "Adds a section to a page, at index (0 is first) or at the end. Needs sites:write.",
    input: z.strictObject({
      siteId,
      pageId,
      revision,
      index: z.number().int().nonnegative().optional(),
      section,
    }),
    run: ({ deps, principal }, { siteId: site, pageId: id, ...input }) =>
      addSection(deps, principal, site, id, input),
    answer: changed,
    example: { sectionId: "hero", page: outline },
  }),
  operation({
    name: "updateSection",
    route: `PATCH ${sections}/:sectionId`,
    agents: "write",
    module: null,
    description:
      "Changes a section's props, variant (null is the standard one) or both. mode merge changes the top-level props sent, null removing one; replace sets them all. Needs sites:write.",
    input: z.strictObject({
      siteId,
      pageId,
      sectionId,
      revision,
      props: sectionProps.optional(),
      mode: z.enum(["merge", "replace"]).default("merge"),
      variant: z.string().max(40).nullable().optional(),
    }),
    run: ({ deps, principal }, { siteId: site, pageId: id, sectionId: of, ...input }) =>
      updateSection(deps, principal, site, id, of, input),
    answer: changed,
    example: { sectionId: "hero", page: outline },
  }),
  operation({
    name: "moveSection",
    route: `POST ${sections}/:sectionId/move`,
    agents: "write",
    module: null,
    description: "Moves a section to another index on its page; 0 is first. Needs sites:write.",
    input: z.strictObject({
      siteId,
      pageId,
      sectionId,
      revision,
      toIndex: z.number().int().nonnegative(),
    }),
    run: ({ deps, principal }, { siteId: site, pageId: id, sectionId: of, ...input }) =>
      moveSection(deps, principal, site, id, of, input),
    answer: changed,
    example: { sectionId: "hero", page: outline },
  }),
  operation({
    name: "duplicateSection",
    route: `POST ${sections}/:sectionId/duplicate`,
    agents: "write",
    module: null,
    status: 201,
    description: "Copies a section to right after it. Needs sites:write.",
    input: z.strictObject({ siteId, pageId, sectionId, revision }),
    run: ({ deps, principal }, { siteId: site, pageId: id, sectionId: of, ...input }) =>
      duplicateSection(deps, principal, site, id, of, input),
    answer: changed,
    example: { sectionId: "hero-2", page: outline },
  }),
  operation({
    name: "removeSection",
    route: `DELETE ${sections}/:sectionId`,
    agents: "write",
    module: null,
    description: "Removes a section from its page. Needs sites:write.",
    input: z.strictObject({ siteId, pageId, sectionId, revision }),
    run: ({ deps, principal }, { siteId: site, pageId: id, sectionId: of, ...input }) =>
      removeSection(deps, principal, site, id, of, input),
    answer: changed,
    example: { sectionId: "hero", page: outline },
  }),
];
