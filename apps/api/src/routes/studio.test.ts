import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "@forge/db";
import { pino } from "pino";
import { afterAll, beforeAll, expect, it } from "vitest";
import { apiTestDatabaseUrl, testAuth, testServices } from "../../test/support";
import { type App, createApp } from "../app";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 1 });
let parent: string;
let app: App;

beforeAll(async () => {
  parent = await mkdtemp(join(tmpdir(), "studio-"));
  const dist = join(parent, "dist");
  await mkdir(join(dist, "assets"), { recursive: true });
  await writeFile(join(dist, "index.html"), "<!doctype html><title>Studio</title>");
  await writeFile(join(dist, "assets", "app-1a2b.js"), "export {}");
  await writeFile(join(parent, "secret.txt"), "outside");
  await symlink(join(parent, "secret.txt"), join(dist, "assets", "linked.txt"));
  app = createApp({
    logger: pino({ level: "silent" }),
    readiness: {},
    services: testServices(db),
    auth: testAuth(),
    studioDistDir: dist,
  });
});
afterAll(async () => {
  await rm(parent, { recursive: true, force: true });
  await close();
});

it.each([
  { path: "/assets/app-1a2b.js", status: 200, body: "export {}", cache: /immutable/ },
  { path: "/sites/abc/edit", status: 200, body: "<!doctype html>", cache: /no-cache/ },
  { path: "/..%2fsecret.txt", status: 404, body: "Not found", cache: null },
  { path: "/assets/%2e%2e/%2e%2e/secret.txt", status: 404, body: "Not found", cache: null },
  { path: "/assets/linked.txt", status: 404, body: "Not found", cache: null },
  { path: "/v1/unknown", status: 404, body: '{"error"', cache: null },
  { path: "/internal/unknown", status: 404, body: '{"error"', cache: null },
])("GET $path: $status", async ({ path, status, body, cache }) => {
  const response = await app.request(path);
  expect(response.status).toBe(status);
  expect(await response.text()).toContain(body);
  if (cache) expect(response.headers.get("cache-control")).toMatch(cache);
});
