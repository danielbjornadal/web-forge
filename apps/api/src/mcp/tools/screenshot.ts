import { pagePathSchema, sectionIdSchema } from "@forge/schema";
import { templates } from "@forge/sections";
import type { ContentBlock, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createPreviewLink } from "../../services/preview";
import { createScreenshotLink } from "../../services/screenshot-links";
import { captureScreenshot } from "../screenshot";
import { annotations, defineTool, siteId, type ToolContext } from "../tool";

/** How long the preview link the screenshot service loads lives. */
const CAPTURE_PREVIEW_TTL_SECONDS = 300;

const osloFormat = new Intl.DateTimeFormat("nb-NO", {
  timeZone: "Europe/Oslo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** An ISO time as Norwegian time for summaries: `30.10.2026 14:30 (Norwegian time)`. */
export function osloTime(iso: string): string {
  const parts = Object.fromEntries(
    osloFormat.formatToParts(new Date(iso)).map((part) => [part.type, part.value]),
  );
  return `${parts.day}.${parts.month}.${parts.year} ${parts.hour}:${parts.minute} (Norwegian time)`;
}

/** The screenshot tool, when the deployment has the screenshot service. */
export function registerScreenshotTool(server: McpServer, ctx: ToolContext) {
  const { deps, principal, options } = ctx;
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
              "A section id from getPage, or the header or footer id from getSite. Captures only that section at full size, for reading text that the full page shrinks.",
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
}
