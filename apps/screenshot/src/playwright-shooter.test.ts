import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { pino } from "pino";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type AllowedPrefix, captureTarget, parseAllowedPrefixes } from "./allow-list";
import { PlaywrightShooter } from "./playwright-shooter";
import { type CaptureRequest, viewports } from "./shooter";

const PAGE_HEIGHT = 1500;
const MAX_HEIGHT = 1000;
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

const pages: Record<string, () => string> = {
  "/_preview/abc/": () =>
    html(`
    <main></main>
    <img src="${externalOrigin}/pixel.png" alt="">
    <iframe src="/_preview/other/frame"></iframe>
    <script>
      window.open("${externalOrigin}/popup");
      fetch("${externalOrigin}/beacon").catch(() => {});
      fetch("/_preview/other/secret").catch(() => {});
      fetch("/private").catch(() => {});
    </script>`),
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
img, iframe { position: absolute; top: 0; left: 0; width: 10px; height: 10px; border: 0; }`;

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
