import { pagePathSchema, sectionIdSchema } from "@forge/schema";
import { templates } from "@forge/sections";
import type { ContentBlock, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createClaimLink, createClaimLinkInputSchema } from "../../services/claims";
import { getDraft } from "../../services/draft";
import { createPreviewLink, createPreviewLinkInputSchema } from "../../services/preview";
import { getSnapshot, listSnapshots, publishSite, rollbackSite } from "../../services/publish";
import { createScreenshotLink } from "../../services/screenshot-links";
import { getSite } from "../../services/sites";
import { siteId } from "../inputs";
import { captureScreenshot } from "../screenshot";
import { annotations, defineTool, type ToolContext, ToolFailure } from "../tool";
import { groupIssues, osloTime, sectionOutline, siteAddress } from "../views";

/** How long the preview link the screenshot service loads lives. */
const CAPTURE_PREVIEW_TTL_SECONDS = 300;

const snapshotId = z.string().describe("A snapshot id from forge_list_snapshots.");

const snapshotOutput = z.looseObject({
  snapshot: z.looseObject({ id: z.string(), number: z.number() }),
});

export function registerPublishingTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal, options } = ctx;

  defineTool(
    server,
    ctx,
    "forge_validate_site",
    {
      title: "Validate the draft",
      description:
        "Checks the whole draft as a publish would: section props, page links, media and collection references, paths. Lists the issues grouped by site settings, page (with each section's index, id and type) and collection, each with a readable location.",
      input: z.strictObject({ siteId }),
      output: z.looseObject({
        valid: z.boolean(),
        issueCount: z.number(),
        groups: z.array(z.unknown()),
      }),
      annotations: annotations.read,
    },
    async ({ siteId: site }) => {
      const draft = await getDraft(deps, principal, site);
      return {
        summary: draft.valid
          ? `The draft (revision ${draft.draftRevision}) is valid and can be published.`
          : `The draft (revision ${draft.draftRevision}) has ${draft.issues.length} issues to fix before publishing.`,
        data: {
          valid: draft.valid,
          draftRevision: draft.draftRevision,
          issueCount: draft.issues.length,
          groups: groupIssues(draft.document, draft.issues),
        },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_create_preview_link",
    {
      title: "Create a preview link",
      description:
        "A signed link that shows the current draft, including unpublished changes, until it expires. Anyone with the link sees the draft: share it only with the people who should.",
      input: z.strictObject({
        siteId,
        path: createPreviewLinkInputSchema.shape.path.describe(
          "The page to open; the home page by default.",
        ),
        ttlSeconds: createPreviewLinkInputSchema.shape.ttlSeconds.describe(
          "How long the link works, 60–21600 seconds.",
        ),
      }),
      output: z.looseObject({ url: z.string(), expiresAt: z.string() }),
      annotations: annotations.create,
    },
    async ({ siteId: site, ...input }) => {
      const { url, expiresAt } = await createPreviewLink(deps, principal, site, input);
      return { summary: `Preview until ${osloTime(expiresAt)}: ${url}`, data: { url, expiresAt } };
    },
  );

  const screenshot = options.screenshot;
  if (screenshot)
    defineTool(
      server,
      ctx,
      "forge_screenshot_page",
      {
        title: "Screenshot a draft page",
        description:
          "An image of a draft page as visitors will see it, desktop (1440 px wide) or mobile (390 px wide). Use it to check the layout, images, contrast and text length before publishing; template shows the draft in another template without changing the site. Images load before the capture, and embeds such as maps show as grey boxes labelled with their title. A long page is shrunk when shown; sectionId captures one section at full size.",
        input: z.strictObject({
          siteId,
          path: pagePathSchema.default("/").describe("The page's path."),
          viewport: z.enum(["desktop", "mobile"]).default("desktop"),
          fullPage: z
            .boolean()
            .default(true)
            .describe("true captures the whole page, false only the first screen."),
          sectionId: sectionIdSchema
            .optional()
            .describe(
              "A section id from forge_get_page, also the header or footer id from forge_get_site. Captures only that section at full size, for reading text that the full page shrinks.",
            ),
          template: z
            .enum(Object.keys(templates) as [string, ...string[]])
            .optional()
            .describe("Show the draft in this template instead of the site's own."),
          link: z
            .boolean()
            .default(false)
            .describe(
              "true also answers a public address of the image that works for 15 minutes, for a tool that takes a file by address, such as an e-mail attachment. Anyone with the address sees the image.",
            ),
        }),
        annotations: annotations.read,
      },
      async ({ siteId: site, path, viewport, fullPage, sectionId, template, link: share }) => {
        const link = await createPreviewLink(
          { ...deps, preview: { ...deps.preview, baseUrl: screenshot.previewBaseUrl } },
          principal,
          site,
          { path, ttlSeconds: CAPTURE_PREVIEW_TTL_SECONDS },
        );
        const url = template ? `${link.url}?template=${encodeURIComponent(template)}` : link.url;
        const shot = await captureScreenshot(screenshot, {
          url,
          viewport,
          fullPage,
          elementId: sectionId,
        });
        const size = shot.width && shot.height ? `${shot.width}×${shot.height} px` : "unknown size";
        const what = sectionId ? `Section ${sectionId} of ${path}` : path;
        const cutOff = shot.truncated
          ? `, cut off: the ${sectionId ? "section" : "page"} is taller than the capture limit`
          : "";
        const pending =
          shot.pendingImages > 0
            ? `; ${shot.pendingImages} ${shot.pendingImages === 1 ? "image" : "images"} had not loaded`
            : "";
        const summary = `${what} on ${viewport}${template ? ` in the ${template} template` : ""}: ${size}, ${shot.mimeType}${cutOff}${pending}.`;
        const content: ContentBlock[] = [
          { type: "image", data: shot.data.toString("base64"), mimeType: shot.mimeType },
        ];
        if (!share) return { summary, content };
        const shared = await createScreenshotLink(deps, {
          baseUrl: screenshot.linkBaseUrl,
          shot,
          viewport,
        });
        return {
          summary: `${summary} Public address until ${osloTime(shared.expiresAt)}: ${shared.url}`,
          content,
          data: shared,
        };
      },
    );

  defineTool(
    server,
    ctx,
    "forge_publish_site",
    {
      title: "Publish the site",
      description:
        "Makes the current draft live as the site's next snapshot. A draft with issues is refused with invalid_document; run forge_validate_site first. Returns the snapshot and the address the site is served on.",
      input: z.strictObject({ siteId }),
      output: snapshotOutput,
      annotations: annotations.create,
    },
    async ({ siteId: site }) => {
      const snapshot = await publishSite(deps, principal, site);
      const { siteUrl } = siteAddress(await getSite(deps, principal, site), options.sitesBaseUrl);
      return {
        summary: `Published snapshot ${snapshot.number}; the site is served at ${siteUrl}.`,
        data: { snapshot, siteUrl },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_list_snapshots",
    {
      title: "List snapshots",
      description: "The site's published versions, newest first, marking the one being served.",
      input: z.strictObject({ siteId }),
      output: z.looseObject({ snapshots: z.array(z.looseObject({ id: z.string() })) }),
      annotations: annotations.read,
    },
    async ({ siteId: site }) => {
      const snapshots = await listSnapshots(deps, principal, site);
      return { summary: `${snapshots.length} snapshots`, data: { snapshots } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_get_snapshot",
    {
      title: "Get a snapshot",
      description:
        "What the site held in a published version: its settings and the outline of its pages, and with path that page in full with every section's props. Use it to compare with the draft or to bring back content that was changed; forge_rollback_site serves the whole version again.",
      input: z.strictObject({
        siteId,
        snapshotId,
        path: pagePathSchema.optional().describe("The path of a page to answer in full."),
      }),
      output: snapshotOutput,
      annotations: annotations.read,
    },
    async ({ siteId: site, snapshotId: id, path }) => {
      const { snapshot, document } = await getSnapshot(deps, principal, site, id);
      const page = document.pages.find((p) => p.path === path);
      if (path !== undefined && !page)
        throw new ToolFailure("not_found", `The snapshot has no page at ${path}`, {
          paths: document.pages.map((p) => p.path),
        });
      return {
        summary: `Snapshot ${snapshot.number}, published ${osloTime(snapshot.createdAt)}: ${document.pages.length} pages${page ? `, with ${page.path} in full` : ""}.`,
        data: {
          snapshot,
          settings: document.site,
          pages: document.pages.map(({ id: pageId, path: at, title, sections }) => ({
            id: pageId,
            path: at,
            title,
            sections: sections.map(sectionOutline),
          })),
          ...(page && { page }),
        },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_rollback_site",
    {
      title: "Roll back the site",
      description:
        "Serves an earlier snapshot of the site again. The draft stays as it is; the next publish replaces the rollback.",
      input: z.strictObject({
        siteId,
        snapshotId,
      }),
      output: snapshotOutput,
      annotations: { ...annotations.update, destructiveHint: true },
    },
    async ({ siteId: site, snapshotId: id }) => {
      const snapshot = await rollbackSite(deps, principal, site, id);
      return { summary: `Serving snapshot ${snapshot.number} again.`, data: { snapshot } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_create_claim_link",
    {
      title: "Create a claim link",
      description:
        "A single-use link for the business owner to take over the site: they sign in to the Studio and become its owner, and the site goes live. Only for a site nobody has claimed yet. It expires after ttlDays, and the site's older unused links stop working. With email, only the account with that address can use it. Needs the workspace:admin scope.",
      input: z.strictObject({
        siteId,
        email: createClaimLinkInputSchema.shape.email.describe(
          "The owner's e-mail address, when known.",
        ),
        ttlDays: createClaimLinkInputSchema.shape.ttlDays.describe("Days the link works, 1–30."),
      }),
      output: z.looseObject({ url: z.string(), expiresAt: z.string() }),
      annotations: { ...annotations.create, destructiveHint: true },
    },
    async ({ siteId: site, ...input }) => {
      const { url, expiresAt, claimLink } = await createClaimLink(deps, principal, site, input);
      return {
        summary: `Claim link, valid until ${osloTime(expiresAt)}: ${url}. It is shown only now; pass it to the owner.`,
        data: { url, expiresAt, claimLinkId: claimLink.id, email: claimLink.email },
      };
    },
  );
}
