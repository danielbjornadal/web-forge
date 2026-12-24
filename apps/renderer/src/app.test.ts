import {
  type FontFamily,
  fontFamilies,
  type SiteDocument,
  validateSiteDocument,
} from "@forge/schema";
import { pino } from "pino";
import { expect, it } from "vitest";
import { demoDocument } from "../../../packages/db/src/seed/demo-content";
import { createApp } from "./app";
import { buildFonts } from "./assets";
import type { FormSubmission } from "./forms/api";
import { defaultTrustedProxies, parseTrustedProxies } from "./forms/proxies";
import { signFormToken } from "./forms/token";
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
  '<section id="board"><a href="/om-oss">Om oss</a><img src="/_media/logo-svg/original" srcset="/_media/logo-svg/w480.webp 480w, /_media/logo-svg/w960.webp 960w" alt=""><p title=" srcset=" class="note">Merk</p></section>';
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
            { id: "home-booking", type: "booking", props: {} },
          ],
        }
      : page,
  ),
  site: {
    ...seeded.document.site,
    favicon: { mediaId: "logo-svg" },
    files: [{ path: "/.well-known/example.json", mediaId: "listing-json" }],
  },
  media: [
    {
      id: "logo-svg",
      kind: "image",
      mime: "image/svg+xml",
      storageKey: "sites/site-1/media/logo-svg/original.svg",
    },
    {
      id: "listing-json",
      kind: "document",
      mime: "application/json",
      storageKey: "sites/site-1/media/listing-json/original.json",
    },
  ],
  customSections: [
    { slug: "board", name: "Board", fields: {}, css: "@layer utilities { .board {} }</style>" },
  ],
  rendered: { board: boardHtml },
};

/** A document whose data source `bookings` the live content updates, with a key figure and a custom section reading it. */
const liveDocument: SiteDocument = {
  ...document,
  pages: document.pages.map((page) =>
    page.path === "/"
      ? {
          ...page,
          sections: [
            {
              id: "figures",
              type: "keyFigures",
              props: {
                items: [
                  { label: "Ledige timer", value: { source: "bookings", path: "available_today" } },
                ],
              },
            },
            { id: "board", type: "custom:board", props: {} },
            { id: "reviews", type: "reviews", props: {} },
          ],
        }
      : page,
  ),
  dataSources: [
    { slug: "bookings", name: "Bookings", url: "https://bookings.example/api", refreshSeconds: 60 },
  ],
  data: { bookings: { value: { available_today: 46 }, fetchedAt: "2026-11-26T11:00:00.000Z" } },
};

/** The document in bokmål with an English translation the published site shows, and nynorsk it does not. */
const bilingualDocument: SiteDocument = {
  ...document,
  site: {
    ...document.site,
    languages: [
      { locale: "en-GB", live: true },
      { locale: "nn-NO", live: false },
    ],
  },
  translations: {
    "en-GB": {
      texts: [
        { source: "Om oss", value: "About us" },
        { source: "Kom innom", value: "Drop by" },
      ],
      paths: { "page-about": "/about-us" },
    },
    "nn-NO": { texts: [] },
  },
};

/** A site that is live when it is claimed, unless `live` says otherwise. */
const site = (
  id: string,
  status: RendererSite["status"],
  live = status === "claimed",
): RendererSite => ({
  id,
  slug: id,
  status,
  previewToken: "abcd2345",
  publishedSnapshotId: `${id}-snapshot`,
  liveAt: live ? new Date("2026-12-01T10:00:00Z") : null,
});

/** A claimed site per font family, on `font<n>.test`, whose theme sets the family for headings and text. */
const familyNames = Object.keys(fontFamilies) as FontFamily[];
const fontSites = new Map(familyNames.map((family, i) => [`font${i}`, family]));
const fontHost = (family: FontFamily) => `font${familyNames.indexOf(family)}.test`;

const hostTable: Record<string, ResolvedHost> = {
  ...Object.fromEntries(
    [...fontSites.keys()].map((id) => [`${id}.test`, { site: site(id, "claimed"), via: "domain" }]),
  ),
  "bakeri.no": { site: site("claimed", "claimed"), via: "domain" },
  "timebok.no": { site: site("live", "claimed"), via: "domain" },
  "bilingual.no": { site: site("bilingual", "claimed"), via: "domain" },
  "draft-abcd2345.sites.test": {
    site: site("draft", "draft"),
    via: "preview-token",
  },
  "live-draft.no": { site: site("live-draft", "draft", true), via: "domain" },
  "private.no": { site: site("private", "claimed", false), via: "domain" },
  "closed.no": { site: site("archived", "archived", true), via: "domain" },
  "www.bakerietnordnes.no": { site: site("with-primary", "claimed"), via: "domain" },
  "bakerietnordnes.no": { site: site("with-primary", "claimed"), via: "domain" },
  "with-primary-abcd2345.sites.test": {
    site: site("with-primary", "claimed"),
    via: "preview-token",
  },
  "draft-with-primary-abcd2345.sites.test": {
    site: site("draft-with-primary", "draft"),
    via: "preview-token",
  },
  "nilsen-abcd2345.sites.test": { site: site("nilsen", "claimed"), via: "preview-token" },
};

const primaries: Record<string, string> = {
  "with-primary": "www.bakerietnordnes.no",
  "draft-with-primary": "www.draftbakeri.no",
};

const hosts: HostResolver = {
  resolve: async (hostname) => hostTable[hostname] ?? null,
  primaryHostname: async (siteId) => primaries[siteId] ?? null,
};

const previewToken = "preview-token-0123456789";
const bilingualPreviewToken = "preview-token-bilingual";
const documents: DocumentSource = {
  published: async (published) => {
    if (published.id === "live") return liveDocument;
    if (published.id === "bilingual") return bilingualDocument;
    const family = fontSites.get(published.id);
    if (!family) return document;
    const theme = { ...document.site.theme, fonts: { heading: family, body: family } };
    return { ...document, site: { ...document.site, theme } };
  },
  preview: async (token) =>
    token === previewToken
      ? { ok: true, siteId: "draft", document, issues: [] }
      : token === bilingualPreviewToken
        ? { ok: true, siteId: "bilingual", document: bilingualDocument, issues: [] }
        : { ok: false, reason: "invalid_token" },
};

const listingJson = '{"name":"Bakeriet","open":true}';
const media: MediaStore = {
  get: async (key) =>
    key === "sites/site-1/media/logo-svg/original.svg"
      ? { kind: "found", body: new Blob(["<svg/>"]).stream() }
      : key === "sites/site-1/media/listing-json/original.json"
        ? { kind: "found", body: new Blob([listingJson]).stream() }
        : { kind: "missing" },
};

const formsSecret = "test-forms-signing-secret-0123456789abcdef";
const submissions: FormSubmission[] = [];
const bookingCalls: { siteId: string; path: string; body?: unknown }[] = [];
const trustedProxies = parseTrustedProxies(defaultTrustedProxies);
if ("problems" in trustedProxies) throw new Error("The default trusted proxies are invalid");

const logLines: string[] = [];
const app = createApp({
  logger: pino({ level: "info" }, { write: (line: string) => logLines.push(line) }),
  hosts,
  documents,
  live: {
    overlay: async (published) =>
      published.id === "live"
        ? {
            data: {
              bookings: { value: { available_today: 47 }, fetchedAt: "2026-11-26T11:59:00.000Z" },
            },
            rendered: { board: '<section id="board">Live board</section>' },
            reviews: {
              moderated: true,
              items: [{ rating: 5, comment: "Veldig fornøyd", month: "2026-11" }],
            },
          }
        : null,
  },
  media,
  assets: {
    stylesheet: { path: "/_forge/assets/site.a.css", contentType: "text/css", body: "" },
    script: { path: "/_forge/assets/site.a.js", contentType: "text/javascript", body: "" },
    previewScript: {
      path: "/_forge/assets/preview.a.js",
      contentType: "text/javascript",
      body: "",
    },
    bookingScript: {
      path: "/_forge/assets/booking.a.js",
      contentType: "text/javascript",
      body: "",
    },
    fonts: await buildFonts(),
  },
  readiness: {},
  previewHost: "preview.test",
  sitesDomain: "sites.test",
  studioOrigin: "http://studio.test",
  https: true,
  now: () => new Date("2026-11-26T12:00:00Z"),
  forms: {
    signingSecret: formsSecret,
    api: {
      submit: async (submission) => {
        submissions.push(submission);
        return { ok: true };
      },
    },
    turnstileSiteKey: "0x4AAAAAAA-test",
    trustedProxies,
    clientIpHeader: "cf-connecting-ip",
  },
  bookings: {
    signingSecret: formsSecret,
    trustedProxies,
    clientIpHeader: "cf-connecting-ip",
    api: {
      call: async (siteId, path, init) => {
        const body = init.method === "POST" ? init.body : undefined;
        bookingCalls.push({ siteId, path, body });
        const startsAt = (body as { fields?: { startsAt?: string } } | undefined)?.fields?.startsAt;
        if (path.startsWith("bookings/")) return { status: 200, body: { feedback: "given" } };
        if (startsAt === "taken") return { status: 409, body: { error: { code: "slot_taken" } } };
        return init.method === "POST"
          ? { status: 201, body: { status: "confirmed", serviceName: "Klipp" } }
          : { status: 200, body: { open: true, services: [], employees: [], horizonDays: 60 } };
      },
    },
  },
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
    "a published page of a live site nobody has claimed",
    "live-draft.no",
    "/",
    200,
    (r) => expect(r.headers.get("x-robots-tag")).toBeNull(),
  ],
  [
    "a published page of a claimed site made private",
    "private.no",
    "/",
    200,
    (r) => expect(r.headers.get("x-robots-tag")).toContain("noindex"),
  ],
  [
    "the published page of an unclaimed site on its preview hostname",
    "draft-abcd2345.sites.test",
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
      expect(body).toContain('<p title=" srcset=" class="note">Merk</p>');
      expect(body).toContain('data-section-id="unrendered"');
    },
  ],
  ["an unknown host", "unknown.test", "/", 404],
  ["an archived site", "closed.no", "/", 410],
  [
    "a page with a contact form, allowing Turnstile",
    "bakeri.no",
    "/",
    200,
    (r, body) => {
      expect(r.headers.get("content-security-policy")).toContain("challenges.cloudflare.com");
      expect(body).toContain('data-sitekey="0x4AAAAAAA-test"');
    },
  ],
  [
    "a page without a contact form, not allowing Turnstile",
    "bakeri.no",
    "/om-oss",
    200,
    (r) =>
      expect(r.headers.get("content-security-policy")).not.toContain("challenges.cloudflare.com"),
  ],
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
  [
    "a draft page with https canonical and social addresses behind TLS termination",
    "preview.test",
    `/_preview/${previewToken}/om-oss`,
    200,
    (_r, body) => {
      expect(body).toContain('<link rel="canonical" href="https://preview.test/om-oss"');
      expect(body).toContain('<meta property="og:url" content="https://preview.test/om-oss"');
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
  [
    "a site's primary domain, canonical to it",
    "www.bakerietnordnes.no",
    "/om-oss",
    200,
    (r, body) => {
      expect(r.headers.get("x-robots-tag")).toBeNull();
      expect(body).toContain('<link rel="canonical" href="https://www.bakerietnordnes.no/om-oss"');
    },
  ],
  [
    "another domain of a site with a primary one",
    "bakerietnordnes.no",
    "/om-oss?ref=1",
    301,
    (r) => expect(r.headers.get("location")).toBe("https://www.bakerietnordnes.no/om-oss?ref=1"),
  ],
  [
    "the preview-token hostname of a claimed site with a primary domain",
    "with-primary-abcd2345.sites.test",
    "/",
    301,
    (r) => expect(r.headers.get("location")).toBe("https://www.bakerietnordnes.no/"),
  ],
  [
    "the preview-token hostname of a claimed site without a primary domain",
    "nilsen-abcd2345.sites.test",
    "/om-oss?ref=1",
    301,
    (r) => expect(r.headers.get("location")).toBe("https://nilsen.sites.test/om-oss?ref=1"),
  ],
  [
    "the preview-token hostname of an unclaimed site with a primary domain",
    "draft-with-primary-abcd2345.sites.test",
    "/",
    200,
    (r) => expect(r.headers.get("x-robots-tag")).toContain("noindex"),
  ],
  [
    "a page in a further language under its prefix, with links to the page in every language",
    "bilingual.no",
    "/en/about-us",
    200,
    (_r, body) => {
      expect(body).toContain('<html lang="en-GB"');
      expect(body).toContain("<title>About us");
      expect(body).toContain('hreflang="nb-NO" href="https://bilingual.no/om-oss"');
      expect(body).toContain('hreflang="x-default" href="https://bilingual.no/om-oss"');
      expect(body).toContain('href="/om-oss" hrefLang="nb-NO"');
      expect(body).not.toContain('hreflang="nn-NO"');
    },
  ],
  [
    "a page of a further language with its main-language path",
    "bilingual.no",
    "/en/om-oss",
    301,
    (r) => expect(r.headers.get("location")).toBe("/en/about-us"),
  ],
  ["a language the published site does not show", "bilingual.no", "/nn/om-oss", 404],
  [
    "a language the published site does not show yet in the preview",
    "preview.test",
    `/_preview/${bilingualPreviewToken}/nn/om-oss`,
    200,
    (_r, body) => expect(body).toContain('<html lang="nn-NO"'),
  ],
  [
    "a site file with its bytes and type",
    "bakeri.no",
    "/.well-known/example.json",
    200,
    (r, body) => {
      expect(body).toBe(listingJson);
      expect(r.headers.get("content-type")).toBe("application/json");
      expect(r.headers.get("content-security-policy")).toContain("sandbox");
    },
  ],
  [
    "a site file of the draft",
    "preview.test",
    `/_preview/${previewToken}/.well-known/example.json`,
    200,
    (r, body) => {
      expect(body).toBe(listingJson);
      expect(r.headers.get("cache-control")).toBe("private, no-store");
    },
  ],
  ["a file path the site has no file at", "bakeri.no", "/.well-known/other.json", 404],
  [
    "/favicon.ico, sent to the favicon's file",
    "bakeri.no",
    "/favicon.ico",
    302,
    (r) => expect(r.headers.get("location")).toBe("/_media/logo-svg/original"),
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

it.each(familyNames)(
  "serves the font files of %s that its @font-face rules name",
  async (family) => {
    const body = await request(fontHost(family), "/").then((r) => r.text());
    const rules = body.match(/@font-face \{[^}]*\}/g) ?? [];
    const urls = rules.map((rule) => {
      expect(rule).toContain(`font-family: "${family}"`);
      return /url\("([^"]+)"\)/.exec(rule)?.[1] ?? "";
    });
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      const response = await request(fontHost(family), url);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("font/woff2");
    }
  },
);

const renderedAgo = (seconds: number, sectionId = "home-contact", siteId = "claimed") =>
  signFormToken(
    formsSecret,
    { siteId, sectionId },
    new Date(Date.parse("2026-11-26T12:00:00Z") - seconds * 1000),
  );

const post = (
  host: string,
  path: string,
  body: string,
  json: boolean,
  peer: string,
  headers: Record<string, string> = {},
) =>
  app.request(
    `http://${host}${path}`,
    {
      method: "POST",
      headers: {
        host,
        "content-type": json ? "application/json" : "application/x-www-form-urlencoded",
        ...(json && { accept: "application/json" }),
        "cf-connecting-ip": "203.0.113.7",
        ...headers,
      },
      body,
    },
    { incoming: { socket: { remoteAddress: peer, remotePort: 40_000, remoteFamily: "IPv4" } } },
  );

const form = (values: Record<string, string>) => new URLSearchParams(values).toString();
const message = { name: "Kari", email: "kari@example.no", message: "Hei" };

it.each<{
  name: string;
  host?: string;
  path?: string;
  body: () => string;
  json?: boolean;
  /** The connection's peer; by default a proxy inside the trusted ranges. */
  peer?: string;
  headers?: Record<string, string>;
  status: number;
  forwarded: boolean;
  check?: Check;
}>([
  {
    name: "a filled-in honeypot as sent, without forwarding it",
    body: () => form({ ...message, website: "https://spam.example", _ts: renderedAgo(60) }),
    status: 303,
    forwarded: false,
    check: (r) => expect(r.headers.get("location")).toBe("/?sent=1#home-contact"),
  },
  {
    name: "a post sooner than 3 s after rendering as sent, without forwarding it",
    body: () => form({ ...message, _ts: renderedAgo(1) }),
    status: 303,
    forwarded: false,
  },
  {
    name: "a time stamp signed for another section with 400",
    body: () => form({ ...message, _ts: renderedAgo(60, "home-hours") }),
    status: 400,
    forwarded: false,
  },
  {
    name: "a time stamp less than a minute in the future, from another clock",
    body: () => form({ ...message, _ts: renderedAgo(-30) }),
    status: 303,
    forwarded: true,
  },
  {
    name: "a time stamp older than a day with 400",
    body: () => form({ ...message, _ts: renderedAgo(25 * 3600) }),
    status: 400,
    forwarded: false,
  },
  {
    name: "a post on the preview host with 403",
    host: "preview.test",
    path: `/_preview/${previewToken}/_forge/forms/home-contact`,
    body: () => form({ ...message, _ts: renderedAgo(60) }),
    status: 403,
    forwarded: false,
  },
  {
    name: "a section that is not a contact form with 404",
    path: "/_forge/forms/home-hours",
    body: () => form({ ...message, _ts: renderedAgo(60, "home-hours") }),
    status: 404,
    forwarded: false,
  },
  {
    name: "a form post with a redirect back to the page",
    body: () => form({ ...message, _ts: renderedAgo(60) }),
    status: 303,
    forwarded: true,
    check: (r) => {
      expect(r.headers.get("location")).toBe("/?sent=1#home-contact");
      expect(submissions.at(-1)).toMatchObject({
        siteId: "claimed",
        snapshotId: "claimed-snapshot",
        sectionId: "home-contact",
        pagePath: "/",
        fields: message,
        hostname: "bakeri.no",
        ip: "203.0.113.7",
      });
    },
  },
  {
    name: "a post on a domain that is not the site's primary one, without redirecting it",
    host: "bakerietnordnes.no",
    body: () => form({ ...message, _ts: renderedAgo(60, "home-contact", "with-primary") }),
    status: 303,
    forwarded: true,
    check: (r) => expect(r.headers.get("location")).toBe("/?sent=1#home-contact"),
  },
  {
    name: "a post from a peer outside the trusted proxies, ignoring its visitor header",
    body: () => form({ ...message, _ts: renderedAgo(60) }),
    peer: "198.51.100.9",
    status: 303,
    forwarded: true,
    check: () => expect(submissions.at(-1)?.ip).toBe("198.51.100.9"),
  },
  {
    name: "a post naming its visitor in a header other than the configured one, by the proxy",
    body: () => form({ ...message, _ts: renderedAgo(60) }),
    headers: { "cf-connecting-ip": "", "x-real-ip": "203.0.113.99" },
    status: 303,
    forwarded: true,
    check: () => expect(submissions.at(-1)?.ip).not.toBe("203.0.113.99"),
  },
  {
    name: "a post in a further language with its language and the page in it",
    host: "bilingual.no",
    path: "/en/_forge/forms/home-contact",
    body: () => form({ ...message, _ts: renderedAgo(60, "home-contact", "bilingual") }),
    status: 303,
    forwarded: true,
    check: (r) => {
      expect(r.headers.get("location")).toBe("/en?sent=1#home-contact");
      expect(submissions.at(-1)).toMatchObject({ locale: "en-GB", pagePath: "/en" });
    },
  },
  {
    name: "a post in a language the site does not show with 404",
    host: "bilingual.no",
    path: "/nn/_forge/forms/home-contact",
    body: () => form({ ...message, _ts: renderedAgo(60, "home-contact", "bilingual") }),
    status: 404,
    forwarded: false,
  },
  {
    name: "a post from the site's own page with its Origin",
    headers: { origin: "http://bakeri.no", "sec-fetch-site": "same-origin" },
    body: () => form({ ...message, _ts: renderedAgo(60) }),
    status: 303,
    forwarded: true,
  },
  {
    name: "a post another site's page sent with 403",
    headers: { "sec-fetch-site": "cross-site" },
    body: () => form({ ...message, _ts: renderedAgo(60) }),
    status: 403,
    forwarded: false,
  },
  {
    name: "a post from a sibling site under the sites domain with 403",
    headers: { origin: "https://other.sites.test", "sec-fetch-site": "same-site" },
    body: () => form({ ...message, _ts: renderedAgo(60) }),
    status: 403,
    forwarded: false,
  },
  {
    name: "a post whose Origin names another host with 403",
    headers: { origin: "https://evil.example" },
    body: () => form({ ...message, _ts: renderedAgo(60) }),
    status: 403,
    forwarded: false,
  },
  {
    name: "a post of the site script with JSON",
    body: () => JSON.stringify({ ...message, _ts: renderedAgo(60) }),
    json: true,
    status: 200,
    forwarded: true,
    check: async (r) => expect(await r.json()).toMatchObject({ ok: true }),
  },
])("answers $name", async (row) => {
  const { host = "bakeri.no", path, body, json = false, peer = "10.0.0.5", headers } = row;
  const { status, forwarded, check } = row;
  const before = submissions.length;
  const response = await post(
    host,
    path ?? "/_forge/forms/home-contact",
    body(),
    json,
    peer,
    headers,
  );
  expect(response.status).toBe(status);
  expect(submissions.length).toBe(before + (forwarded ? 1 : 0));
  await check?.(response, "");
});

it("answers a path of many slashes before a letter without stalling", async () => {
  const started = performance.now();
  const response = await request("bakeri.no", `${"/".repeat(100_000)}x`);
  expect(response.status).toBe(404);
  expect(performance.now() - started).toBeLessThan(1000);
});

it("serves a published page with its live data, custom sections and reviews", async () => {
  const body = await (await request("timebok.no", "/")).text();
  expect(body).toContain("Veldig fornøyd");
  expect(body).toContain('<section id="board">Live board</section>');
  expect(body).toMatch(/<dd[^>]*>47<\/dd>/);
  expect(body).not.toMatch(/<dd[^>]*>46<\/dd>/);
});

const booking = {
  serviceId: "00000000-0000-4000-8000-000000000001",
  startsAt: "2026-12-07T09:00:00.000Z",
  name: "Kari",
  email: "kari@example.no",
};

it.each<{
  name: string;
  method?: "GET" | "POST";
  host?: string;
  path?: string;
  body?: () => string;
  headers?: Record<string, string>;
  status: number;
  forwarded: boolean;
  check?: Check;
}>([
  {
    name: "a booking, forwarding it with the page and the visitor's address",
    body: () => form({ ...booking, _ts: renderedAgo(60, "home-booking") }),
    status: 200,
    forwarded: true,
    check: async (r) => {
      expect(await r.json()).toMatchObject({ ok: true, status: "confirmed" });
      expect(bookingCalls.at(-1)).toMatchObject({
        siteId: "claimed",
        path: "snapshots/claimed-snapshot/bookings/home-booking",
        body: { pagePath: "/", fields: booking, hostname: "bakeri.no", ip: "203.0.113.7" },
      });
    },
  },
  {
    name: "a booking on a page in a further language with its language",
    host: "bilingual.no",
    path: "/en/_forge/booking/home-booking",
    body: () => form({ ...booking, _ts: renderedAgo(60, "home-booking", "bilingual") }),
    status: 200,
    forwarded: true,
    check: () => expect(bookingCalls.at(-1)).toMatchObject({ body: { locale: "en-GB" } }),
  },
  {
    name: "a filled-in honeypot as booked, without forwarding it",
    body: () => form({ ...booking, website: "x", _ts: renderedAgo(60, "home-booking") }),
    status: 200,
    forwarded: false,
  },
  {
    name: "a time the API says is taken with 409 slot_taken",
    body: () => form({ ...booking, startsAt: "taken", _ts: renderedAgo(60, "home-booking") }),
    status: 409,
    forwarded: true,
    check: async (r) => expect(await r.json()).toMatchObject({ ok: false, code: "slot_taken" }),
  },
  {
    name: "feedback on a booking, forwarding what the API takes",
    path: "/_forge/booking/home-booking/feedback",
    body: () => form({ token: "t", rating: "4", comment: "Fint", publish: "yes", siteId: "other" }),
    status: 200,
    forwarded: true,
    check: () =>
      expect(bookingCalls.at(-1)).toEqual({
        siteId: "claimed",
        path: "bookings/feedback",
        body: { token: "t", rating: 4, comment: "Fint", displayName: "", publish: true },
      }),
  },
  {
    name: "a booking on the preview host with 403",
    host: "preview.test",
    path: `/_preview/${previewToken}/_forge/booking/home-booking`,
    body: () => form({ ...booking, _ts: renderedAgo(60, "home-booking") }),
    status: 403,
    forwarded: false,
  },
  {
    name: "a booking another site's page sent with 403",
    headers: { "sec-fetch-site": "cross-site" },
    body: () => form({ ...booking, _ts: renderedAgo(60, "home-booking") }),
    status: 403,
    forwarded: false,
  },
  {
    name: "a section that is not a booking with 404",
    path: "/_forge/booking/home-contact",
    body: () => form({ ...booking, _ts: renderedAgo(60, "home-contact") }),
    status: 404,
    forwarded: false,
  },
  {
    name: "what the section offers, cached briefly",
    method: "GET",
    status: 200,
    forwarded: true,
    check: (r) => expect(r.headers.get("cache-control")).toBe("public, max-age=15"),
  },
  {
    name: "a preview's free times from the draft, uncached",
    method: "GET",
    host: "preview.test",
    path: `/_preview/${previewToken}/_forge/booking/home-booking/slots?serviceId=s&from=2026-12-24&to=2026-12-24&siteId=other`,
    status: 200,
    forwarded: true,
    check: (r) => {
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(bookingCalls.at(-1)).toMatchObject({
        siteId: "draft",
        path: "draft/bookings/slots?serviceId=s&from=2026-12-24&to=2026-12-24",
      });
    },
  },
])("answers $name", async (row) => {
  const { host = "bakeri.no", path = "/_forge/booking/home-booking", method = "POST" } = row;
  const before = bookingCalls.length;
  const response =
    method === "GET"
      ? await request(host, path)
      : await post(host, path, row.body?.() ?? "", false, "10.0.0.5", row.headers);
  expect(response.status).toBe(row.status);
  expect(bookingCalls.length).toBe(before + (row.forwarded ? 1 : 0));
  await row.check?.(response, "");
});

it("loads the booking script on pages with a booking section, in previews against the draft", async () => {
  const published = await request("bakeri.no", "/").then((r) => r.text());
  expect(published).toContain('src="/_forge/assets/booking.a.js"');
  expect(published).toContain('data-endpoint="/_forge/booking/home-booking"');
  const preview = await previewPage("");
  expect(preview).toContain('src="/_forge/assets/booking.a.js"');
  expect(preview).toContain(
    `data-endpoint="/_preview/${previewToken}/_forge/booking/home-booking"`,
  );
  expect(await previewPage("om-oss")).not.toContain("booking.a.js");
});

it("holds a visitor to 300 forwarded requests a minute, apart from other visitors", async () => {
  const send = (visitor: string) =>
    post("bakeri.no", "/_forge/forms/home-hours", "", true, "10.0.0.5", {
      "cf-connecting-ip": visitor,
    });
  for (let i = 0; i < 300; i++) await send("203.0.113.200");
  const refused = await send("203.0.113.200");
  expect(refused.status).toBe(429);
  expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
  expect((await send("203.0.113.201")).status).not.toBe(429);
});
