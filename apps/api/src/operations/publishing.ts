import { defaultThemeTokens } from "@forge/schema";
import { z } from "zod";
import { getDraft } from "../services/draft";
import { createPreviewLink, createPreviewLinkInputSchema } from "../services/preview";
import { getSnapshot, listSnapshots, publishSite, rollbackSite } from "../services/publish";
import { getSite } from "../services/sites";
import { siteId, snapshotId } from "./inputs";
import { groupIssues } from "./issues";
import { operation } from "./operation";
import { siteUrl, exampleSnapshot as snapshot } from "./sites";

const rollbackInputSchema = z.strictObject({ snapshotId: z.string() });

/** The draft of a site and its published versions. */
export const publishingOperations = [
  operation({
    name: "validateSite",
    route: null,
    agents: "read",
    description:
      "Checks the draft as a publish would. Lists its issues by scope: site, page, collection and document, each with a readable location, and with locale when a translation has it. Needs sites:read.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => {
      const draft = await getDraft(deps, principal, input.siteId);
      return {
        valid: draft.valid,
        draftRevision: draft.draftRevision,
        groups: groupIssues(draft.document, draft.issues),
      };
    },
    example: {
      valid: false,
      draftRevision: 12,
      groups: [
        {
          scope: "page",
          pageId: "c1d8f7f6-31a7-4a57-8f7f-6f0a4b6a9d01",
          path: "/om-oss",
          title: "Om oss",
          issues: [
            {
              code: "dangling_page_link",
              message: "The link leads to a page the site does not have",
              location: "Page /om-oss › section 2 (services) › items[0].link",
              section: { index: 1, id: "services", type: "services" },
              field: "items[0].link",
              path: ["pages", 1, "sections", 1, "props", "items", 0, "link"],
            },
          ],
        },
      ],
    },
  }),
  operation({
    name: "getDraft",
    route: "GET /sites/:siteId/draft",
    agents: { none: "getSite, getPage and validateSite answer the draft in parts" },
    input: z.strictObject({ siteId }),
    run: ({ deps, principal }, input) => getDraft(deps, principal, input.siteId),
  }),
  operation({
    name: "createPreviewLink",
    route: "POST /sites/:siteId/preview-links",
    agents: "write",
    module: null,
    status: 201,
    description:
      "A link that shows the current draft until it expires, 60 to 21600 seconds. Anyone with it sees the draft, so share it only with who should. Needs sites:write.",
    input: z.strictObject({ siteId, ...createPreviewLinkInputSchema.shape }),
    run: ({ deps, principal }, { siteId: id, ...input }) =>
      createPreviewLink(deps, principal, id, input),
    answer: ({ url, expiresAt }) => ({ url, expiresAt }),
    example: { url: "https://preview.example.com/…", expiresAt: "2030-01-05T10:00:00.000Z" },
  }),
  operation({
    name: "publishSite",
    route: "POST /sites/:siteId/publish",
    agents: "confirm",
    module: null,
    status: 201,
    description:
      "Makes the current draft what visitors see, as the next snapshot. A draft with issues is refused with invalid_document: run validateSite first. Needs publish.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => ({
      snapshot: await publishSite(deps, principal, input.siteId),
    }),
    answer: async ({ snapshot: published }, { deps, principal }, input) => ({
      snapshot: published,
      url: siteUrl(await getSite(deps, principal, input.siteId), deps),
    }),
    example: { snapshot, url: "https://frisor-bryggen.example.com" },
  }),
  operation({
    name: "listSnapshots",
    route: "GET /sites/:siteId/snapshots",
    agents: "read",
    description:
      "The published versions, newest first; isPublished marks the one being served. Needs sites:read.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => ({
      snapshots: await listSnapshots(deps, principal, input.siteId),
    }),
    example: { snapshots: [snapshot] },
  }),
  operation({
    name: "getSnapshot",
    route: "GET /sites/:siteId/snapshots/:snapshotId",
    agents: "read",
    description:
      "What a published version holds: its settings (site), pages with every section's props, and collections with their items. Return only the parts you need. Needs sites:read.",
    input: z.strictObject({ siteId, snapshotId }),
    run: ({ deps, principal }, input) =>
      getSnapshot(deps, principal, input.siteId, input.snapshotId),
    answer: ({ snapshot: found, document: { site, pages, collections, items } }) => ({
      snapshot: found,
      document: { site, pages, collections, items },
    }),
    example: {
      snapshot,
      document: {
        site: {
          name: "Frisør Bryggen",
          templateId: "classic",
          locale: "nb-NO",
          theme: defaultThemeTokens,
        },
        pages: [
          {
            id: "c1d8f7f6-31a7-4a57-8f7f-6f0a4b6a9d01",
            path: "/",
            title: "Hjem",
            sections: [{ id: "hero", type: "hero", props: {} }],
          },
        ],
        collections: [],
        items: [],
      },
    },
  }),
  operation({
    name: "rollbackSite",
    route: "POST /sites/:siteId/rollback",
    agents: "confirm",
    module: null,
    description:
      "Undoes a publish by serving an earlier snapshot again. The draft stays as it is, and the next publish replaces the rollback. Needs publish.",
    input: z.strictObject({ siteId, snapshotId }),
    run: async ({ deps, principal }, { siteId: id, ...input }) => ({
      snapshot: await rollbackSite(
        deps,
        principal,
        id,
        rollbackInputSchema.parse(input).snapshotId,
      ),
    }),
    example: { snapshot },
  }),
];
