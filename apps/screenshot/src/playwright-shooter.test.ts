import { randomBytes } from "node:crypto";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { crc32, deflateSync } from "node:zlib";
import { pino } from "pino";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type AllowedPrefix, captureTarget, parseAllowedPrefixes } from "./allow-list";
import { PlaywrightShooter } from "./playwright-shooter";
import { type CaptureRequest, viewports } from "./shooter";

const PAGE_HEIGHT = 6000;
const MAX_HEIGHT = 5000;
const SECTION_HEIGHT = 300;
const SHARED_PATHS = ["/_forge/assets/"];

let site: Server;
let external: Server;
let siteOrigin: string;
let externalOrigin: string;
let prefixes: AllowedPrefix[];
const siteHits: string[] = [];
const externalHits: string[] = [];
let shooter: PlaywrightShooter;

async function listen(host: string, handler: RequestListener): Promise<[Server, string]> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  return [server, `http://${host}:${(server.address() as AddressInfo).port}`];
}

function html(body: string): string {
  return `<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="stylesheet" href="/_forge/assets/site.css">
  </head>
  <body>${body}</body>
</html>`;
}

/** A photo-sized image of noise, so that decoding it takes the browser real work. */
const PHOTO = { width: 1200, height: 900, top: 3500 };
const PHOTO_PNG = noisePng(PHOTO.width, PHOTO.height);
/** Answers later than the shooter waits for the network to go idle. */
const SLOW_PHOTO = "/_forge/assets/photo.png?delay=2500";

function photoPage(image: string): string {
  return html(
    `<div style="height: ${PHOTO.top}px"></div>${image}<div style="height: 500px"></div>`,
  );
}

function noisePng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const typed = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(typed));
    return Buffer.concat([length, typed, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = randomBytes((width * 3 + 1) * height);
  for (let row = 0; row < height; row++) rows[row * (width * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const pages: Record<string, () => string> = {
  "/_preview/abc/": () =>
    html(`
    <main></main>
    <img src="${externalOrigin}/pixel.png" alt="">
    <img alt="">
    <iframe src="/_preview/other/frame"></iframe>
    <script>
      window.open("${externalOrigin}/popup");
      fetch("${externalOrigin}/beacon").catch(() => {});
      fetch("/_preview/other/secret").catch(() => {});
      fetch("/private").catch(() => {});
    </script>`),
  "/_preview/photo-lazy/": () =>
    photoPage(`<picture>
      <source type="image/webp" srcset="${SLOW_PHOTO} ${PHOTO.width}w" sizes="100vw">
      <img class="photo" src="${SLOW_PHOTO}" loading="lazy" decoding="async" alt="">
    </picture>`),
  "/_preview/photo-eager/": () =>
    photoPage(`<img class="photo" src="/_forge/assets/photo.png" decoding="sync" alt="">`),
  "/_preview/section/": () =>
    html(`<main></main><section id="target" class="red"></section><main></main>`),
  "/_preview/red/": () => html(`<section class="red"></section>`),
  "/_preview/leave-location/": () =>
    html(`<script>
      addEventListener("load", () => setTimeout(() => { location.href = "/_preview/other/"; }, 50));
    </script>`),
  "/_preview/leave-history/": () =>
    html(`<script>
      addEventListener("load", () => setTimeout(() => {
        history.pushState({}, "", "/_preview/other/");
        history.back();
      }, 50));
    </script>`),
};

const STYLESHEET = `html, body { margin: 0; }
main { height: ${PAGE_HEIGHT}px; background: #36c; }
img, iframe { position: absolute; top: 0; left: 0; width: 10px; height: 10px; border: 0; }
img.photo { position: static; display: block; width: ${PHOTO.width}px; height: ${PHOTO.height}px; }
.red { height: ${SECTION_HEIGHT}px; background: #c00; }`;

function capture(path: string, overrides: Partial<CaptureRequest> = {}) {
  const target = captureTarget(`${siteOrigin}${path}`, prefixes, SHARED_PATHS);
  if (!target) throw new Error(`${path} is outside the allowed prefixes`);
  return shooter.capture({
    target,
    viewport: viewports.desktop,
    fullPage: false,
    format: "png",
    ...overrides,
  });
}

function pngSize(image: Buffer) {
  expect(image.subarray(1, 4).toString("latin1")).toBe("PNG");
  return { width: image.readUInt32BE(16), height: image.readUInt32BE(20) };
}

beforeAll(async () => {
  [external, externalOrigin] = await listen("localhost", (request, response) => {
    externalHits.push(request.url ?? "");
    response.end();
  });
  [site, siteOrigin] = await listen("127.0.0.1", (request, response) => {
    const path = request.url ?? "";
    siteHits.push(path);
    if (path === "/_preview/redirect/") {
      response.writeHead(302, { location: `${externalOrigin}/landing` });
      response.end();
      return;
    }
    if (path === "/_forge/assets/site.css") {
      response.setHeader("content-type", "text/css");
      response.end(STYLESHEET);
      return;
    }
    if (path.startsWith("/_forge/assets/photo.png")) {
      response.setHeader("content-type", "image/png");
      const delay = Number(new URL(path, siteOrigin).searchParams.get("delay") ?? 0);
      setTimeout(() => response.end(PHOTO_PNG), delay);
      return;
    }
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(pages[path]?.() ?? html("<p>other</p>"));
  });
  prefixes = parseAllowedPrefixes(`${siteOrigin}/_preview/`);
  shooter = new PlaywrightShooter(
    {
      allowedPrefixes: prefixes,
      timeoutMs: 15_000,
      maxHeight: MAX_HEIGHT,
      maxBytes: 20 * 1024 * 1024,
      recycleAfter: 200,
      // The page is the test's own; the sandbox needs user namespaces the host may not allow.
      chromium: { noSandbox: true, executablePath: process.env.SCREENSHOT_CHROMIUM_EXECUTABLE },
    },
    pino({ level: "silent" }),
  );
  await shooter.start().catch((error: unknown) => {
    throw new Error(
      `Chromium headless shell did not start; install it with "npx playwright-core install chromium-headless-shell". ${error}`,
    );
  });
}, 60_000);

afterAll(async () => {
  await shooter?.close();
  site?.close();
  external?.close();
});

it("captures a mobile page that reaches only its session and the shared assets", async () => {
  const result = await capture("/_preview/abc/", { viewport: viewports.mobile, fullPage: true });

  const scale = viewports.mobile.deviceScaleFactor;
  expect(pngSize(result.image)).toEqual({
    width: viewports.mobile.width * scale,
    height: MAX_HEIGHT * scale,
  });
  expect(result).toMatchObject({
    width: viewports.mobile.width * scale,
    height: MAX_HEIGHT * scale,
    truncated: true,
    pendingImages: 1,
  });
  expect(externalHits).toEqual([]);
  expect(siteHits).toContain("/_forge/assets/site.css");
  expect(siteHits).not.toEqual(
    expect.arrayContaining([expect.stringMatching(/^\/_preview\/other\/|^\/private/)]),
  );
  expect(result.blockedRequests).toEqual(
    expect.arrayContaining([
      `${externalOrigin}/pixel.png`,
      `${externalOrigin}/beacon`,
      `${siteOrigin}/_preview/other/frame`,
      `${siteOrigin}/_preview/other/secret`,
      `${siteOrigin}/private`,
    ]),
  );
  expect(result.blockedRequests.some((entry) => entry.startsWith("popup:"))).toBe(true);
}, 30_000);

it("waits for a slow, lazy, asynchronously decoded photo far below the fold", async () => {
  const lazy = await capture("/_preview/photo-lazy/", { fullPage: true });
  const eager = await capture("/_preview/photo-eager/", { fullPage: true });

  expect(lazy.pendingImages).toBe(0);
  expect(pngSize(lazy.image)).toEqual(pngSize(eager.image));
  expect(lazy.image.equals(eager.image)).toBe(true);
}, 30_000);

it("captures one element at full size, wherever it is on the page", async () => {
  const section = await capture("/_preview/section/", { elementId: "target", fullPage: false });
  const reference = await capture("/_preview/red/", {
    viewport: { ...viewports.desktop, height: SECTION_HEIGHT },
  });

  expect(pngSize(section.image)).toEqual({
    width: viewports.desktop.width,
    height: SECTION_HEIGHT,
  });
  expect(section.image.equals(reference.image)).toBe(true);
  await expect(capture("/_preview/section/", { elementId: "missing" })).rejects.toMatchObject({
    code: "element_not_found",
  });
}, 30_000);

it.each([
  {
    name: "a server-side redirect to another host",
    path: "/_preview/redirect/",
    reason: "net::ERR_NAME_NOT_RESOLVED",
  },
  {
    name: "a location change after load",
    path: "/_preview/leave-location/",
    reason: "navigated_away",
  },
  { name: "a pushState after load", path: "/_preview/leave-history/", reason: "navigated_away" },
])(
  "refuses $name",
  async ({ path, reason }) => {
    await expect(capture(path)).rejects.toMatchObject({
      code: "navigation_failed",
      details: { reason },
    });
    expect(externalHits).toEqual([]);
    expect(siteHits).not.toContain("/_preview/other/");
  },
  30_000,
);
