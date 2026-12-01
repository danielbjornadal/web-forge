import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { MediaVariantFormat } from "@forge/schema";
import sharp, { type Metadata, type Sharp } from "sharp";
import { AppError } from "../../errors";
import type { DetectedType } from "./detect";

/** Widths of the resized copies; only those up to the image's own width are made. */
export const variantWidths = [480, 960, 1600, 2400] as const;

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
 * Whether an encoded still PNG is better stored as JPEG: it has no transparency, and its
 * size shows photographic content.
 */
async function isOpaquePhoto(
  png: Buffer,
  width: number,
  height: number,
  maxPixels: number,
): Promise<boolean> {
  if (png.byteLength <= width * height * PHOTO_PNG_BYTES_PER_PIXEL) return false;
  const { isOpaque } = await sharp(png, { limitInputPixels: maxPixels }).stats();
  return isOpaque;
}

/** sharp's name of each raster format, as `metadata().format` reports it. */
const sharpFormat: Record<string, string> = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "heif",
  "image/gif": "gif",
};

/**
 * Re-encodes a raster image in sRGB without its metadata (EXIF, GPS, XMP, ICC), turned
 * upright from its EXIF orientation, and makes AVIF and WebP copies at
 * each width of `variantWidths` up to its own. Animated images keep their frames and
 * get WebP copies only. A still PNG without transparency whose content is photographic
 * is stored as JPEG, since it is the `<img>` fallback and a photo PNG is many megabytes.
 */
export async function processImage(
  input: string,
  type: DetectedType,
  dir: string,
  maxPixels: number,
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

    const widths: number[] = variantWidths.filter((w) => w <= original.width);
    if (widths.length === 0) widths.push(original.width);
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
