import { type SiteDocument, validateSiteDocument } from "@forge/schema";
import { pino } from "pino";
import { expect, it } from "vitest";
import { demoDocument } from "../../../packages/db/src/seed/demo-content";
import { createApp } from "./app";
import type {
  DocumentSource,
  HostResolver,
  MediaStore,
  RendererSite,
  ResolvedHost,
} from "./sources";

const seeded = validateSiteDocument(demoDocument({ home: "page-home", about: "page-about" }));
if (!seeded.ok) throw new Error("The seeded document is invalid");
const boardHtml =
  '<section id="board"><a href="/om-oss">Om oss</a><img src="/_media/logo-svg/original" srcset="/_media/logo-svg/w480.webp 480w, /_media/logo-svg/w960.webp 960w" alt=""></section>';
const document: SiteDocument = {
  ...seeded.document,
  pages: seeded.document.pages.map((page) =>
    page.path === "/"
      ? {
          ...page,
          sections: [
            ...page.sections,
            { id: "board", type: "custom:board", props: {} },
            { id: "unrendered", type: "custom:board", props: {} },
          ],
        }
      : page,
  ),
  media: [
    {
      id: "logo-svg",
      kind: "image",
      mime: "image/svg+xml",
      storageKey: "sites/site-1/media/logo-svg/original.svg",
    },
  ],
  customSections: [
    { slug: "board", name: "Board", fields: {}, css: "@layer utilities { .board {} }</style>" },
  ],
  rendered: { board: boardHtml },
};

const site = (id: string, status: RendererSite["status"]): RendererSite => ({
  id,
  slug: id,
  status,
  previewToken: "abcdefghijklmnopqrstuvwxyz234567",
  publishedSnapshotId: `${id}-snapshot`,
});

const hostTable: Record<string, ResolvedHost> = {
  "bakeri.no": { site: site("claimed", "claimed"), via: "domain" },
  "abcdefghijklmnopqrstuvwxyz234567.sites.test": {
    site: site("draft", "draft"),
    via: "preview-token",
  },
  "closed.no": { site: site("archived", "archived"), via: "domain" },
};

const hosts: HostResolver = {
  resolve: async (hostname) => hostTable[hostname] ?? null,
  primaryHostname: async () => null,
};

const previewToken = "preview-token-0123456789";
const documents: DocumentSource = {
  published: async () => document,
  preview: async (token) =>
    token === previewToken
      ? { ok: true, siteId: "draft", document, issues: [] }
      : { ok: false, reason: "invalid_token" },
};

const media: MediaStore = {
  get: async (key) =>
    key === "sites/site-1/media/logo-svg/original.svg"
      ? { kind: "found", body: new Blob(["<svg/>"]).stream() }
      : { kind: "missing" },
};

const logLines: string[] = [];
const app = createApp({
  logger: pino({ level: "info" }, { write: (line: string) => logLines.push(line) }),
  hosts,
  documents,
  media,
  assets: {
    stylesheet: { path: "/_forge/assets/site.a.css", contentType: "text/css", body: "" },
    script: { path: "/_forge/assets/site.a.js", contentType: "text/javascript", body: "" },
    previewScript: {
      path: "/_forge/assets/preview.a.js",
      contentType: "text/javascript",
      body: "",
    },
  },
  readiness: {},
  previewHost: "preview.test",
  studioOrigin: "http://studio.test",
  https: true,
  now: () => new Date("2026-11-26T12:00:00Z"),
});

const request = async (host: string, path: string) =>
  app.request(`http://${host}${path}`, { headers: { host } });

const previewPage = (query: string) =>
  request("preview.test", `/_preview/${previewToken}/${query}`).then((r) => r.text());

type Check = (response: Response, body: string) => void | Promise<void>;

it.each<[string, string, string, number, Check?]>([
  [
    "a published page of a claimed site",
    "bakeri.no",
    "/",
    200,
    (r, body) => {
      expect(r.headers.get("x-robots-tag")).toBeNull();
      expect(body).not.toContain("noindex");
    },
  ],
  [
    "the published page of an unclaimed site on its preview hostname",
    "abcdefghijklmnopqrstuvwxyz234567.sites.test",
    "/",
    200,
    (r) => expect(r.headers.get("x-robots-tag")).toContain("noindex"),
  ],
  [
    "a published page with the rendered HTML of its custom sections",
    "bakeri.no",
    "/",
    200,
    (_r, body) => {
      expect(body).toContain(boardHtml);
      expect(body).not.toContain('data-section-id="unrendered"');
    },
  ],
  [
    "a published page with the CSS of its custom section types",
    "bakeri.no",
    "/",
    200,
    (_r, body) => {
      expect(body).toContain("<style>@layer utilities { .board {} }<\\/style></style>");
    },
  ],
  [
    "a draft page with the addresses of its custom sections under the preview prefix",
    "preview.test",
    `/_preview/${previewToken}/`,
    200,
    (_r, body) => {
      const prefix = `/_preview/${previewToken}`;
      expect(body).toContain(`<a href="${prefix}/om-oss">Om oss</a>`);
      expect(body).toContain(
        `srcset="${prefix}/_media/logo-svg/w480.webp 480w, ${prefix}/_media/logo-svg/w960.webp 960w"`,
      );
      expect(body).toContain('data-section-id="unrendered"');
    },
  ],
  ["an unknown host", "unknown.test", "/", 404],
  ["an archived site", "closed.no", "/", 410],
  [
    "a redirect of the site",
    "bakeri.no",
    "/about",
    301,
    (r) => expect(r.headers.get("location")).toBe("/om-oss"),
  ],
  ["a missing page", "bakeri.no", "/finnes-ikke", 404],
  [
    "a path with a trailing slash",
    "bakeri.no",
    "/om-oss/",
    301,
    (r) => expect(r.headers.get("location")).toBe("/om-oss"),
  ],
  [
    "a draft page in preview",
    "preview.test",
    `/_preview/${previewToken}/om-oss`,
    200,
    (r, body) => {
      expect(body).toContain("data-field=");
      expect(r.headers.get("content-security-policy")).toContain(
        "frame-ancestors http://studio.test",
      );
    },
  ],
  [
    "a draft page in another template",
    "preview.test",
    `/_preview/${previewToken}/?template=modern`,
    200,
    async (_r, body) => {
      expect(body).not.toBe(await previewPage(""));
      expect(await previewPage("?template=unknown")).toBe(await previewPage(""));
    },
  ],
  [
    "the preview script on a preview page only",
    "preview.test",
    `/_preview/${previewToken}/`,
    200,
    async (_r, body) => {
      expect(body).toContain('src="/_forge/assets/preview.a.js"');
      expect(body).toContain('data-studio-origin="http://studio.test"');
      expect(await request("bakeri.no", "/").then((r) => r.text())).not.toContain("preview.a.js");
    },
  ],
  ["a preview with an invalid token", "preview.test", "/_preview/not-a-valid-token-0000/", 404],
  [
    "a preview without logging its token",
    "preview.test",
    `/_preview/${previewToken}/om-oss`,
    200,
    () => {
      const logged = logLines.join("");
      expect(logged).toContain("/_preview/[redacted]/om-oss");
      expect(logged).not.toContain(previewToken);
    },
  ],
  ["a media item the document does not reference", "bakeri.no", "/_media/unknown/original", 404],
  [
    "an SVG",
    "bakeri.no",
    "/_media/logo-svg/original",
    200,
    (r) => expect(r.headers.get("content-security-policy")).toContain("sandbox"),
  ],
])("answers %s", async (_name, host, path, status, check) => {
  const response = await request(host, path);
  expect(response.status).toBe(status);
  await check?.(response, await response.text());
});
