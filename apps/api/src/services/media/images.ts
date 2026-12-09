import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { MediaVariantFormat } from "@forge/schema";
import sharp, { type Metadata, type Sharp } from "sharp";
import { AppError } from "../../errors";
import type { DetectedType } from "./detect";

/** Widths of the resized copies; see `variantWidthsFor` for the ones an image gets. */
export const variantWidths = [480, 960, 1600, 2400] as const;

/**
 * The widths of an image's variants: each of `variantWidths` below its own width, and
 * its own width capped at the largest, so the largest variant shows it at full size.
 */
export function variantWidthsFor(width: number): number[] {
  const full = Math.min(width, Math.max(...variantWidths));
  return [...variantWidths.filter((w) => w < full), full];
}

export type ImageFile = { path: string; byteSize: number; width: number; height: number };

export type ProcessedImage = {
  /** The type the original is stored as: the uploaded one, or JPEG for an opaque photo PNG. */
  stored: { mime: string; ext: string };
  original: ImageFile;
  variants: (ImageFile & { format: MediaVariantFormat; mime: string })[];
};

/**
 * Bytes per pixel above which a re-encoded PNG counts as a photo. Logos, icons and
 * screenshots with flat colour compress far below it; photos with noise and gradients
 * keep most of their 3 bytes per pixel.
 */
const PHOTO_PNG_BYTES_PER_PIXEL = 1;

/**
 * Mean alpha (of 255) from which a PNG counts as opaque. Shops export photos with a
 * fully transparent edge of a few pixels, which stays well below 1 % of the image;
 * logos and icons with real transparency fall far below it.
 */
const OPAQUE_ALPHA_MEAN = 0.99 * 255;

/**
 * Whether an encoded still PNG is better stored as JPEG: it has no alpha channel or one
 * that is opaque almost everywhere, and its size shows photographic content.
 */
async function isOpaquePhoto(
  png: Buffer,
  width: number,
  height: number,
  maxPixels: number,
): Promise<boolean> {
  if (png.byteLength <= width * height * PHOTO_PNG_BYTES_PER_PIXEL) return false;
  const { isOpaque, channels } = await sharp(png, { limitInputPixels: maxPixels }).stats();
  if (isOpaque) return true;
  const alpha = channels[channels.length - 1];
  return alpha !== undefined && alpha.mean >= OPAQUE_ALPHA_MEAN;
}

/** sharp's name of each raster format, as `metadata().format` reports it. */
const sharpFormat: Record<string, string> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "heif",
  "image/gif": "gif",
};

/** Formats whose every encoding loses detail. */
const lossyMimes = new Set(["image/jpeg", "image/webp", "image/avif"]);

/**
 * Re-encodes a raster image in sRGB without its metadata (EXIF, GPS, XMP, ICC), turned
 * upright from its EXIF orientation, and makes AVIF and WebP copies at the widths of
 * `variantWidthsFor`. Animated images keep their frames and get WebP copies only. A still
 * PNG whose content is photographic and that is opaque (or nearly, see
 * `OPAQUE_ALPHA_MEAN`) is flattened onto white and stored as JPEG, since it is the
 * `<img>` fallback and a photo PNG is many megabytes.
 *
 * `keepLossyOriginal` is for an input that is already a stored original (without
 * metadata, upright): a JPEG, WebP or AVIF is then kept as it is instead of losing
 * detail to another encoding, and `original.path` is the input.
 */
export function processImage(
  input: string,
  type: DetectedType,
  dir: string,
  maxPixels: number,
  options: { keepLossyOriginal?: boolean } = {},
): Promise<ProcessedImage> {
  return withImageSlot(() => encodeImage(input, type, dir, maxPixels, options));
}

/**
 * Images processed at once. Each one decodes up to `maxPixels` about nine times, so more at
 * once would take the API's CPU and memory from every other request; the rest wait their turn.
 */
const IMAGE_SLOTS = 2;
let busySlots = 0;
const waiting: (() => void)[] = [];

async function withImageSlot<T>(task: () => Promise<T>): Promise<T> {
  if (busySlots < IMAGE_SLOTS) busySlots++;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await task();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else busySlots--;
  }
}

async function encodeImage(
  input: string,
  type: DetectedType,
  dir: string,
  maxPixels: number,
  { keepLossyOriginal = false }: { keepLossyOriginal?: boolean },
): Promise<ProcessedImage> {
  const options = { limitInputPixels: maxPixels, animated: true } as const;
  let metadata: Metadata;
  try {
    metadata = await sharp(input, options).metadata();
  } catch {
    throw new AppError("unsupported_media_type", "The image cannot be read");
  }
  if (metadata.format !== sharpFormat[type.mime])
    throw new AppError("unsupported_media_type", "The image content does not match its format");
  const animated = (metadata.pages ?? 1) > 1;
  const open = () => {
    const image = sharp(input, options);
    return animated ? image : image.rotate();
  };

  try {
    let stored = { mime: type.mime, ext: type.ext };
    let original: ImageFile;
    if (type.mime === "image/png" && !animated) {
      const { data: png, info } = await open().png().toBuffer({ resolveWithObject: true });
      let bytes = png;
      if (await isOpaquePhoto(png, info.width, info.height, maxPixels)) {
        stored = { mime: "image/jpeg", ext: "jpg" };
        bytes = await sharp(png, { limitInputPixels: maxPixels })
          .flatten({ background: "#ffffff" })
          .jpeg({ quality: 90, mozjpeg: true })
          .toBuffer();
      }
      const originalPath = join(dir, `original.${stored.ext}`);
      await writeFile(originalPath, bytes);
      original = {
        path: originalPath,
        byteSize: bytes.byteLength,
        width: info.width,
        height: info.height,
      };
    } else if (keepLossyOriginal && lossyMimes.has(type.mime)) {
      original = {
        path: input,
        byteSize: (await stat(input)).size,
        width: metadata.width ?? 0,
        height: metadata.pageHeight ?? metadata.height ?? 0,
      };
    } else {
      const image = open();
      const encoded: Sharp =
        type.mime === "image/jpeg"
          ? image.jpeg({ quality: 90, mozjpeg: true })
          : type.mime === "image/png"
            ? image.png()
            : type.mime === "image/webp"
              ? image.webp({ quality: 90 })
              : type.mime === "image/avif"
                ? image.avif({ quality: 70 })
                : image.gif();
      const originalPath = join(dir, `original.${type.ext}`);
      const info = await encoded.toFile(originalPath);
      original = {
        path: originalPath,
        byteSize: info.size,
        width: info.width,
        height: info.pageHeight ?? info.height,
      };
    }

    const widths = variantWidthsFor(original.width);
    const formats: MediaVariantFormat[] = animated ? ["webp"] : ["avif", "webp"];
    const variants: ProcessedImage["variants"] = [];
    for (const width of widths)
      for (const format of formats) {
        const path = join(dir, `w${width}.${format}`);
        const resized = open().resize({ width, withoutEnlargement: true });
        const out = await (format === "avif"
          ? resized.avif({ quality: 55, effort: 4 })
          : resized.webp({ quality: 78 })
        ).toFile(path);
        variants.push({
          path,
          format,
          mime: `image/${format}`,
          byteSize: out.size,
          width: out.width,
          height: out.pageHeight ?? out.height,
        });
      }
    return { stored, original, variants };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("unsupported_media_type", "The image cannot be processed");
  }
}
