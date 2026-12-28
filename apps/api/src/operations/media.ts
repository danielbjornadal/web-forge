import { mediaKinds } from "@forge/schema";
import { z } from "zod";
import {
  deleteMedia,
  getMedia,
  importMediaFromUrl,
  importMediaInputSchema,
  listMedia,
  type MediaView,
  reprocessMedia,
  updateMedia,
  updateMediaInputSchema,
} from "../services/media/service";
import { paging, siteId } from "./inputs";
import { operation, removal } from "./operation";
import { mediaSummary } from "./views";

const media = "/sites/:siteId/media" as const;

const mediaId = z.string().describe("from listMedia");

const summary: ReturnType<typeof mediaSummary> = {
  id: "4e5f6071-8293-4a4b-9c5d-6e7f80910a2b",
  kind: "image",
  mime: "image/jpeg",
  width: 1600,
  height: 1067,
  alt: "Salongen",
  filename: "salong.jpg",
  byteSize: 214_000,
  sourceUrl: "https://www.example.no/salong.jpg",
  variants: 6,
  createdAt: "2030-01-05T09:00:00.000Z",
};

const summarized = (answer: { media: MediaView }) => ({ media: mediaSummary(answer.media) });

/**
 * The media of a site. The routes that take or answer a file are in `routes/v1/media.ts`, and
 * agents see and send files with `forge_get_media` and `forge_upload_media`.
 */
export const mediaOperations = [
  operation({
    name: "listMedia",
    route: `GET ${media}`,
    agents: "read",
    description:
      "The site's media, newest first. variants is the number of resized copies. forge_get_media shows what an image or a file holds. Needs sites:read.",
    input: z.strictObject({ siteId, kind: z.enum(mediaKinds).optional(), ...paging(200, 50) }),
    run: ({ deps, principal }, { siteId: site, ...query }) =>
      listMedia(deps, principal, site, query),
    answer: ({ media: found, total }) => ({ media: found.map(mediaSummary), total }),
    example: { media: [summary], total: 1 },
  }),
  operation({
    name: "importMedia",
    route: `POST ${media}/import`,
    agents: "write",
    module: null,
    status: ({ created }: { created: boolean }) => (created ? 201 : 200),
    // As many files as the service takes in at once for a workspace.
    parallel: 2,
    description:
      "Downloads an image, PDF, video, audio, JSON, TXT or CSV file from a public http(s) address into the site. Import every image you keep, the logo too, at the best resolution the source has. Images are stored without metadata and with resized copies, and a photo sent as PNG as JPEG; other files stay byte for byte. created is false when the site already has the file. A large photo takes many seconds: start at most 4 imports together with Promise.all, and import the rest in further scripts. Needs media:write.",
    input: z.strictObject({
      siteId,
      url: importMediaInputSchema.shape.url,
      alt: importMediaInputSchema.shape.alt.describe(
        "what the image shows, in the site's language",
      ),
      filename: importMediaInputSchema.shape.filename.describe("from the address when absent"),
    }),
    run: ({ deps, principal }, { siteId: site, ...input }) =>
      importMediaFromUrl(deps, principal, site, input),
    answer: ({ media: stored, created }) => ({ media: mediaSummary(stored), created }),
    example: { media: summary, created: true },
  }),
  operation({
    name: "getMedia",
    route: `GET ${media}/:mediaId`,
    agents: { tool: "forge_get_media" },
    input: z.strictObject({ siteId, mediaId }),
    run: async ({ deps, principal }, input) => ({
      media: await getMedia(deps, principal, input.siteId, input.mediaId),
    }),
  }),
  operation({
    name: "updateMedia",
    route: `PATCH ${media}/:mediaId`,
    agents: "write",
    module: null,
    description:
      "Changes a media item's alt text or file name; null removes one. Image fields without an alt text of their own fall back to this one. Needs media:write.",
    input: z.strictObject({
      siteId,
      mediaId,
      alt: updateMediaInputSchema.shape.alt,
      filename: updateMediaInputSchema.shape.filename,
    }),
    run: async ({ deps, principal }, { siteId: site, mediaId: id, ...input }) => ({
      media: await updateMedia(deps, principal, site, id, input),
    }),
    answer: summarized,
    example: { media: summary },
  }),
  removal({
    name: "deleteMedia",
    route: `DELETE ${media}/:mediaId`,
    description:
      "Deletes a media item and its files. Refused with media_in_use, listing where, while the draft or the published site uses it. Needs media:write.",
    input: z.strictObject({ siteId, mediaId }),
    run: ({ deps, principal }, input) => deleteMedia(deps, principal, input.siteId, input.mediaId),
  }),
  operation({
    name: "reprocessMedia",
    route: null,
    agents: "write",
    module: null,
    description:
      "Rebuilds an image stored earlier with the current image rules, for one that looks soft or is a multi-megabyte PNG photo. The live site keeps the old files until the next publish. Not for SVG. Needs media:write.",
    input: z.strictObject({ siteId, mediaId }),
    run: async ({ deps, principal }, input) => ({
      media: await reprocessMedia(deps, principal, input.siteId, input.mediaId),
    }),
    answer: summarized,
    example: { media: summary },
  }),
];
