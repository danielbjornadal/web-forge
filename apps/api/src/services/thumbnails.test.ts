import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createDb, eq, sites } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  apiTestDatabaseUrl,
  seedSite,
  seedWorkspace,
  testServices,
  testSigningSecret,
} from "../../test/support";
import { memoryMediaStorage } from "./media/storage";
import { verifyPreviewToken } from "./preview";
import { refreshSiteThumbnail, thumbnailKey } from "./thumbnails";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
const previewBaseUrl = "http://preview.test";
let workspaceId: string;
let server: Server;
let serviceUrl: string;
/** What the fake screenshot service answers next, and the page addresses it was sent. */
let answer: "image" | "error" = "image";
const requested: string[] = [];

beforeAll(async () => {
  await truncateAll(db);
  workspaceId = await seedWorkspace(db, "thumbnails");
  const shot = await sharp({
    create: { width: 1440, height: 900, channels: 3, background: "#2f5d8a" },
  })
    .webp()
    .toBuffer();
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      requested.push((JSON.parse(body) as { url: string }).url);
      if (answer === "error") {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { code: "internal", message: "Broken" } }));
        return;
      }
      res.writeHead(200, {
        "content-type": "image/webp",
        "x-image-width": "1440",
        "x-image-height": "900",
      });
      res.end(shot);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  serviceUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await close();
});

it.each([
  { name: "a capture", serviceAnswers: "image", kept: "the new thumbnail" },
  { name: "a failed capture", serviceAnswers: "error", kept: "the previous thumbnail" },
] as const)("$name keeps $kept", async ({ serviceAnswers }) => {
  const { siteId } = await seedSite(db, workspaceId, `thumb-${serviceAnswers}`);
  const previous = new Date("2026-12-01T10:00:00Z");
  await db.update(sites).set({ thumbnailAt: previous }).where(eq(sites.id, siteId));
  const storage = memoryMediaStorage();
  await storage.put(thumbnailKey(siteId), new Uint8Array([1, 2, 3]), {
    contentType: "image/webp",
    contentLength: 3,
  });
  answer = serviceAnswers;
  const deps = testServices(db, {
    storage,
    screenshot: { url: serviceUrl, token: "t".repeat(32), previewBaseUrl, linkBaseUrl: "" },
  });

  const captured = await refreshSiteThumbnail(deps, siteId);

  const token = requested.at(-1)?.match(/^http:\/\/preview\.test\/_preview\/([^/]+)\/$/)?.[1];
  expect(verifyPreviewToken(testSigningSecret, token ?? "", new Date()).siteId).toBe(siteId);
  const [row] = await db.select().from(sites).where(eq(sites.id, siteId));
  const stored = storage.objects.get(thumbnailKey(siteId));
  if (serviceAnswers === "image") {
    expect(captured).toBe(true);
    expect(row?.thumbnailAt?.getTime()).toBeGreaterThan(previous.getTime());
    expect(await sharp(stored?.bytes).metadata()).toMatchObject({
      format: "webp",
      width: 640,
      height: 400,
    });
  } else {
    expect(captured).toBe(false);
    expect(row?.thumbnailAt).toEqual(previous);
    expect(stored?.bytes).toEqual(Buffer.from([1, 2, 3]));
  }
});
