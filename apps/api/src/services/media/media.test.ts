import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createDb, eq, media as mediaTable, sites, snapshots } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { mediaRefSchema } from "@forge/schema";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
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
import { mediaRef } from "../draft";
import { addSection, getPage } from "../pages";
import { variantWidthsFor } from "./images";
import { deleteMedia, reprocessMedia, uploadMedia, uploadMediaBytes } from "./service";
import { memoryMediaStorage, originalKey, variantKey } from "./storage";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
const storage = memoryMediaStorage();
let deps: ServiceDeps;
let principal: Principal;
let siteId: string;
let homeId: string;

beforeAll(async () => {
  await truncateAll(db);
  const base = testServices(db, { storage });
  // Room for a photo PNG large enough that a 4 px edge is under 1 % of it.
  deps = {
    ...base,
    media: { ...base.media, maxBytes: { ...base.media.maxBytes, image: 16 * 1024 * 1024 } },
  };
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
  {
    name: "JSON that does not parse",
    filename: "data.json",
    bytes: Buffer.from('{"open": true'),
  },
  {
    name: "text named page.html",
    filename: "page.html",
    bytes: Buffer.from("<p>Hello</p>"),
  },
  {
    name: "binary bytes named notes.txt",
    filename: "notes.txt",
    bytes: Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe, 0x10]),
  },
])("refuses $name by its content", async ({ filename, bytes }) => {
  const outcome = await uploadMediaBytes(deps, principal, siteId, { bytes, filename }).then(
    () => "stored",
    codeOf,
  );
  expect(outcome).toBe("unsupported_media_type");
});

it.each([
  { name: "many comments", text: `${"<!---->".repeat(27)}x` },
  { name: "many doctypes", text: `${"<!DOCTYPE svg  >".repeat(27)}x` },
  { name: "a doctype that never ends", text: `<!DOCTYPE svg${" ".repeat(200_000)}` },
])("refuses a prolog of $name without stalling", async ({ text }) => {
  const bytes = Buffer.from(text);
  const started = performance.now();
  const outcome = await uploadMediaBytes(deps, principal, siteId, {
    bytes,
    filename: "logo.svg",
  }).then(() => "stored", codeOf);
  expect(outcome).toBe("unsupported_media_type");
  expect(performance.now() - started).toBeLessThan(1000);
});

it("removes the file it took in when the rest of the upload fails", async () => {
  let dir = "";
  const failing = uploadMedia(deps, principal, siteId, async (ingest) => {
    const file = await ingest([Buffer.from('{"open":true}')], "data.json");
    dir = file.dir;
    throw new AppError("bad_request", "Malformed multipart body: more than one file");
  });
  expect(await failing.then(() => "stored", codeOf)).toBe("bad_request");
  expect(dir).not.toBe("");
  expect(existsSync(dir)).toBe(false);
});

it.each([
  { filename: "data.json", mime: "application/json", text: '{"name":"Acme","open":true}' },
  { filename: "notes.txt", mime: "text/plain", text: "Contact: mailto:post@example.com\n" },
  { filename: "prices.csv", mime: "text/csv", text: "item;price\r\nbread;45\r\n" },
])("stores $filename as a document with its bytes unchanged", async ({ filename, mime, text }) => {
  const bytes = Buffer.from(text);
  const { media } = await uploadMediaBytes(deps, principal, siteId, { bytes, filename });
  expect(media).toMatchObject({ kind: "document", mime, byteSize: bytes.length });
  expect(storage.objects.get(media.storageKey)?.bytes.equals(bytes)).toBe(true);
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
    "1000.avif",
    "1000.webp",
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

it.each([
  { width: 300, widths: [300] },
  { width: 770, widths: [480, 770] },
  { width: 1000, widths: [480, 960, 1000] },
  { width: 3000, widths: [480, 960, 1600, 2400] },
])("gives an image $width px wide variants at $widths", ({ width, widths }) => {
  expect(variantWidthsFor(width)).toEqual(widths);
});

type Noise = { type: "gaussian"; mean: number; sigma: number };
const canvas = (noise?: Noise, width = 400, height = 300) =>
  sharp({
    create: { width, height, channels: 3, background: "#1d4e7a", ...(noise && { noise }) },
  });
const noise = { type: "gaussian", mean: 128, sigma: 40 } as const;
/** Faint noise: still photo-sized as PNG, but quick to encode at full size. */
const faintNoise = { type: "gaussian", mean: 128, sigma: 3 } as const;
const transparentEdge = (px: number) => ({
  top: px,
  bottom: px,
  left: px,
  right: px,
  background: { r: 0, g: 0, b: 0, alpha: 0 },
});

it.each([
  {
    name: "a noisy opaque PNG (a photo)",
    image: () => canvas(noise),
    mime: "image/jpeg",
    ext: "jpg",
  },
  {
    name: "a noisy PNG photo with a 4 px transparent edge",
    image: () => canvas(faintNoise, 1792, 1792).ensureAlpha().extend(transparentEdge(4)),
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
])(
  "stores $name as $mime",
  async ({ image, mime, ext }) => {
    const bytes = await image().png().toBuffer();
    const { media } = await uploadMediaBytes(deps, principal, siteId, {
      bytes,
      filename: "image.png",
    });
    expect(media.mime).toBe(mime);
    expect(media.storageKey).toMatch(new RegExp(`/original\\.${ext}$`));
    const original = storage.objects.get(media.storageKey);
    expect((await sharp(original?.bytes).metadata()).format).toBe(ext === "jpg" ? "jpeg" : "png");
  },
  30_000,
);

it("rebuilds an image stored without its full-size variant, keeping its id and old files", async () => {
  const id = randomUUID();
  const png = await canvas(faintNoise, 770, 400).png().toBuffer();
  const old = {
    original: originalKey(siteId, id, "png"),
    variant: variantKey(siteId, id, 480, "webp"),
  };
  await storage.put(old.original, png, { contentType: "image/png", contentLength: png.length });
  await storage.put(old.variant, Buffer.from("w480"), {
    contentType: "image/webp",
    contentLength: 4,
  });
  await db.insert(mediaTable).values({
    id,
    siteId,
    kind: "image",
    sha256: "a".repeat(64),
    storageKey: old.original,
    mime: "image/png",
    byteSize: png.length,
    width: 770,
    height: 400,
    alt: "Salongen",
    variants: [{ format: "webp", width: 480, height: 249, byteSize: 4, storageKey: old.variant }],
  });
  // A published version shows the image as it was.
  await db.insert(snapshots).values({
    siteId,
    number: 1,
    document: { media: [{ id, storageKey: old.original }] } as never,
    createdBy: "test",
  });
  const revision = async () =>
    (await db.select().from(sites).where(eq(sites.id, siteId)))[0]?.draftRevision ?? 0;
  const before = await revision();

  const rebuilt = await reprocessMedia(deps, principal, siteId, id);

  expect(rebuilt).toMatchObject({ id, alt: "Salongen", mime: "image/jpeg", width: 770 });
  expect(rebuilt.variants.map((v) => `${v.width}.${v.format}`).sort()).toEqual([
    "480.avif",
    "480.webp",
    "770.avif",
    "770.webp",
  ]);
  const keys = [rebuilt.storageKey, ...rebuilt.variants.map((v) => v.storageKey)];
  expect(keys).not.toContain(old.original);
  expect(keys).not.toContain(old.variant);
  for (const key of [...keys, old.original, old.variant])
    expect(storage.objects.has(key), key).toBe(true);
  expect(await revision()).toBeGreaterThan(before);
  const [row] = await db.select().from(mediaTable).where(eq(mediaTable.id, id));
  if (!row) throw new Error("The media row is gone");
  expect(mediaRefSchema.safeParse(mediaRef(row)).error?.issues).toBeUndefined();

  const [withRetained] = await db.select().from(mediaTable).where(eq(mediaTable.id, id));
  expect(withRetained?.retainedBytes).toBe(png.length + 4);

  const [again, overlapping] = await Promise.allSettled([
    reprocessMedia(deps, principal, siteId, id),
    reprocessMedia(deps, principal, siteId, id),
  ]).then((results) =>
    results
      .sort((a, b) => a.status.localeCompare(b.status))
      .map((r) => ("value" in r ? r.value : r.reason)),
  );
  expect(overlapping).toMatchObject({ code: "conflict", details: { reason: "media_changed" } });
  const files = await storage.list(`sites/${siteId}/media/${id}/`);
  expect(files.sort()).toEqual(
    [
      old.original,
      old.variant,
      again.storageKey,
      ...again.variants.map((v: { storageKey: string }) => v.storageKey),
    ].sort(),
  );

  await deleteMedia(deps, principal, siteId.toUpperCase(), id.toUpperCase());
  expect(await storage.list(`sites/${siteId}/media/${id}/`)).toEqual([]);
});

it("stores no more for a workspace than it may, over all its sites", async () => {
  const workspaceId = await seedWorkspace(db, "full");
  const key = keyPrincipal(workspaceId, allScopes);
  const first = (await seedSite(db, workspaceId, "full-1")).siteId;
  const second = (await seedSite(db, workspaceId, "full-2")).siteId;
  const limited = { ...deps, media: { ...deps.media, maxWorkspaceBytes: 100 } };
  const upload = (site: string, length: number) =>
    uploadMediaBytes(limited, key, site, {
      bytes: Buffer.from("x".repeat(length)),
      filename: "notes.txt",
    }).then(() => "stored", codeOf);
  expect(await upload(first, 60)).toBe("stored");
  expect(await upload(second, 41)).toBe("conflict");
  expect(await storage.list(`sites/${second}/`)).toEqual([]);
  expect(await upload(second, 40)).toBe("stored");
});

it("takes in two files of a workspace at once and leaves room for other workspaces", async () => {
  const started: string[] = [];
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const upload = (by: Principal, site: string, name: string) =>
    uploadMedia(deps, by, site, async (ingest) => {
      started.push(name);
      await released;
      return { file: await ingest([Buffer.from(name)], `${name}.txt`) };
    });
  const otherWorkspace = await seedWorkspace(db, "other-uploads");
  const otherSite = (await seedSite(db, otherWorkspace, "other-uploads")).siteId;
  const uploads = ["a1", "a2", "a3"].map((name) => upload(principal, siteId, name));
  await vi.waitFor(() => expect(started).toHaveLength(2));
  uploads.push(upload(keyPrincipal(otherWorkspace, allScopes), otherSite, "b1"));
  await vi.waitFor(() => expect(started).toContain("b1"));
  expect(started).toHaveLength(3);
  release();
  expect((await Promise.all(uploads)).every(({ created }) => created)).toBe(true);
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
