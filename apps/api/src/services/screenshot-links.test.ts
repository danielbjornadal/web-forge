import { expect, it } from "vitest";
import { memoryMediaStorage } from "./media/storage";
import { createScreenshotLink, purgeScreenshotLinks } from "./screenshot-links";

it("deletes the shared screenshots that have expired and keeps the live ones and other files", async () => {
  let now = new Date("2026-12-08T08:00:00Z");
  const storage = memoryMediaStorage();
  const deps = { storage, clock: { now: () => now } };
  const share = () =>
    createScreenshotLink(deps, {
      baseUrl: "http://api.test/v1/screenshots/",
      shot: { data: Buffer.from("jpeg"), mimeType: "image/jpeg" },
      viewport: "mobile",
    });
  const keyOf = (url: string) => `screenshots/${new URL(url).pathname.split("/")[3]}`;

  await storage.put("sites/s/media/m/original.png", Buffer.from("png"), {
    contentType: "image/png",
    contentLength: 3,
  });
  await share();
  now = new Date(now.getTime() + 10 * 60_000);
  const live = await share();
  now = new Date(now.getTime() + 5 * 60_000);

  expect(await purgeScreenshotLinks(deps)).toEqual({ deleted: 1 });
  expect([...storage.objects.keys()].sort()).toEqual(
    [keyOf(live.url), "sites/s/media/m/original.png"].sort(),
  );
});
