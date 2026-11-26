import { readFile, realpath, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { Hono } from "hono";
import type { AppEnv } from "../env";

/** Paths the API answers itself; everything else that is a GET belongs to the Studio. */
const apiPaths = /^\/(v1|auth|mcp|internal|healthz|readyz)(\/|$)/;

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

/**
 * The real path of the file under `root` that a URL path names, or null when it names
 * none or leaves `root`, also by way of a symbolic link.
 */
async function fileFor(root: string, urlPath: string): Promise<string | null> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes("\0") || decoded.split("/").some((part) => part.startsWith(".")))
    return null;
  const realRoot = await realpath(root).catch(() => null);
  if (!realRoot) return null;
  const real = await realpath(resolve(root, `.${decoded}`)).catch(() => null);
  if (!real?.startsWith(realRoot + sep)) return null;
  const info = await stat(real).catch(() => null);
  return info?.isFile() ? real : null;
}

/**
 * The built Studio from `distDir`: its files, hashed assets under `/assets/` cached for
 * a year, and `index.html` for every other path, so the Studio's own router takes over.
 */
export function studioRoutes(distDir: string, previewBaseUrl: string) {
  const root = resolve(distDir);
  const securityHeaders = {
    "content-security-policy": [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      `frame-src ${new URL(previewBaseUrl).origin}`,
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'self'",
    ].join("; "),
    "referrer-policy": "strict-origin-when-cross-origin",
    "x-content-type-options": "nosniff",
  };

  return new Hono<AppEnv>().get("*", async (c, next) => {
    const urlPath = new URL(c.req.url).pathname;
    if (apiPaths.test(urlPath)) return next();

    const file = await fileFor(root, urlPath);
    if (file) {
      const immutable = urlPath.startsWith("/assets/");
      return c.body(new Uint8Array(await readFile(file)), 200, {
        ...securityHeaders,
        "content-type": contentTypes[extname(file).toLowerCase()] ?? "application/octet-stream",
        "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      });
    }
    const index =
      urlPath.startsWith("/assets/") || extname(urlPath) !== ""
        ? null
        : await fileFor(root, "/index.html");
    if (!index) return c.text("Not found", 404, securityHeaders);
    return c.body(new Uint8Array(await readFile(index)), 200, {
      ...securityHeaders,
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-cache",
    });
  });
}
