import { createDb } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testServices,
} from "../../../test/support";
import type { Principal } from "../../auth/principal";
import { AppError } from "../../errors";
import type { ServiceDeps } from "../deps";
import { addSection, getPage } from "../pages";
import { deleteMedia, uploadMediaBytes } from "./service";
import { memoryMediaStorage } from "./storage";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
const storage = memoryMediaStorage();
let deps: ServiceDeps;
let principal: Principal;
let siteId: string;
let homeId: string;

beforeAll(async () => {
  await truncateAll(db);
  deps = testServices(db, { storage });
  const workspaceId = await seedWorkspace(db, "media");
  ({ siteId, homeId } = await seedSite(db, workspaceId, "media"));
  principal = keyPrincipal(workspaceId, allScopes);
});
afterAll(() => close());

const codeOf = (error: unknown) => (error instanceof AppError ? error.code : error);

it.each([
  {
    name: "HTML named photo.png",
    filename: "photo.png",
    bytes: Buffer.from("<!doctype html><html><body><script>alert(1)</script></body></html>"),
  },
  {
    name: "an SVG with a script",
    filename: "logo.svg",
    bytes: Buffer.from(
      '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    ),
  },
  {
    name: "an SVG with an event handler",
    filename: "logo.svg",
    bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect onload="alert(1)"/></svg>'),
  },
])("refuses $name by its content", async ({ filename, bytes }) => {
  const outcome = await uploadMediaBytes(deps, principal, siteId, { bytes, filename }).then(
    () => "stored",
    codeOf,
  );
  expect(outcome).toBe("unsupported_media_type");
});

it("stores an image without metadata, with variants up to its width, once per site", async () => {
  const bytes = await sharp({
    create: { width: 1000, height: 600, channels: 3, background: "#7a3e1d" },
  })
    .jpeg()
    .withExif({ IFD0: { Copyright: "Bakeriet", Artist: "Kari Nordmann" } })
    .toBuffer();
  expect((await sharp(bytes).metadata()).exif).toBeDefined();

  const first = await uploadMediaBytes(deps, principal, siteId, { bytes, filename: "bakery.jpg" });
  expect(first.created).toBe(true);
  expect(first.media).toMatchObject({
    kind: "image",
    mime: "image/jpeg",
    width: 1000,
    height: 600,
  });
  expect(first.media.variants.map((v) => `${v.width}.${v.format}`).sort()).toEqual([
    "480.avif",
    "480.webp",
    "960.avif",
    "960.webp",
  ]);
  const original = storage.objects.get(first.media.storageKey);
  expect(original).toBeDefined();
  expect((await sharp(original?.bytes).metadata()).exif).toBeUndefined();

  const again = await uploadMediaBytes(deps, principal, siteId, { bytes, filename: "copy.jpg" });
  expect(again).toMatchObject({ created: false, media: { id: first.media.id } });
});

const canvas = (noise?: { type: "gaussian"; mean: number; sigma: number }) =>
  sharp({
    create: {
      width: 400,
      height: 300,
      channels: 3,
      background: "#1d4e7a",
      ...(noise && { noise }),
    },
  });
const noise = { type: "gaussian", mean: 128, sigma: 40 } as const;

it.each([
  {
    name: "a noisy opaque PNG (a photo)",
    image: () => canvas(noise),
    mime: "image/jpeg",
    ext: "jpg",
  },
  {
    name: "a noisy PNG with transparency",
    image: () => canvas(noise).ensureAlpha(0.5),
    mime: "image/png",
    ext: "png",
  },
  {
    name: "a flat-colour opaque PNG (a logo)",
    image: () => canvas(),
    mime: "image/png",
    ext: "png",
  },
])("stores $name as $mime", async ({ image, mime, ext }) => {
  const bytes = await image().png().toBuffer();
  const { media } = await uploadMediaBytes(deps, principal, siteId, {
    bytes,
    filename: "image.png",
  });
  expect(media.mime).toBe(mime);
  expect(media.storageKey).toMatch(new RegExp(`/original\\.${ext}$`));
  const original = storage.objects.get(media.storageKey);
  expect((await sharp(original?.bytes).metadata()).format).toBe(ext === "jpg" ? "jpeg" : "png");
});

it("refuses to delete media the draft uses, saying where", async () => {
  const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
  const { media } = await uploadMediaBytes(deps, principal, siteId, {
    bytes,
    filename: "logo.svg",
  });
  const page = await getPage(deps, principal, siteId, homeId);
  await addSection(deps, principal, siteId, homeId, {
    revision: page.revision,
    section: { type: "hero", props: { heading: "Velkommen", image: { mediaId: media.id } } },
  });

  const refusal = await deleteMedia(deps, principal, siteId, media.id).catch((e: unknown) => e);
  expect(refusal).toMatchObject({
    code: "media_in_use",
    details: { usages: [{ in: "page", pageId: homeId }] },
  });
});
