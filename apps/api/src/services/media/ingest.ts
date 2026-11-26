import { createHash } from "node:crypto";
import { mkdtemp, open, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppError } from "../../errors";
import type { MediaKindLimits } from "../deps";
import {
  type DetectedType,
  detectMediaType,
  SNIFF_BYTES,
  SVG_MIME,
  unsafeSvgReason,
} from "./detect";

/** An uploaded or fetched file in a temporary directory, typed by its content. */
export type IngestedFile = {
  dir: string;
  path: string;
  byteSize: number;
  sha256: string;
  type: DetectedType;
  /** Removes the temporary directory. */
  cleanup(): Promise<void>;
};

const tooLarge = (limit: number, kind?: string) =>
  new AppError(
    "payload_too_large",
    kind ? `A ${kind} file may be at most ${limit} bytes` : `A file may be at most ${limit} bytes`,
    { maxBytes: limit },
  );

async function typeOf(head: Buffer): Promise<DetectedType> {
  const type = await detectMediaType(head);
  if (!type)
    throw new AppError(
      "unsupported_media_type",
      "The content is not an accepted type: JPEG, PNG, WebP, AVIF, GIF, SVG, PDF, MP4, WebM, MP3, Ogg, WAV or M4A",
    );
  return type;
}

/**
 * Streams a file to a temporary file while hashing it. The type is decided from the
 * first bytes, after which the byte cap of that kind applies; the stream is stopped as
 * soon as it passes the cap. An SVG is refused when it holds script or similar markup.
 */
export async function ingestStream(
  source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  limits: MediaKindLimits,
): Promise<IngestedFile> {
  const dir = await mkdtemp(join(tmpdir(), "forge-media-"));
  const path = join(dir, "upload");
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    const handle = await open(path, "w");
    const hash = createHash("sha256");
    let byteSize = 0;
    let head: Buffer[] = [];
    let headBytes = 0;
    let type: DetectedType | null = null;
    let limit = Math.max(limits.image, limits.document, limits.audio, limits.video);
    try {
      for await (const chunk of source) {
        const bytes = Buffer.from(chunk);
        byteSize += bytes.length;
        if (!type) {
          head.push(bytes);
          headBytes += bytes.length;
          if (headBytes >= SNIFF_BYTES) {
            type = await typeOf(Buffer.concat(head));
            limit = limits[type.kind];
            head = [];
          }
        }
        if (byteSize > limit) throw tooLarge(limit, type?.kind);
        hash.update(bytes);
        await handle.write(bytes);
      }
    } finally {
      await handle.close();
    }
    if (byteSize === 0) throw new AppError("validation_failed", "The file is empty");
    if (!type) {
      type = await typeOf(Buffer.concat(head));
      if (byteSize > limits[type.kind]) throw tooLarge(limits[type.kind], type.kind);
    }
    if (type.mime === SVG_MIME) {
      const reason = unsafeSvgReason(await readFile(path, "utf8"));
      if (reason)
        throw new AppError("unsupported_media_type", `The SVG is refused: it contains ${reason}`, {
          reason: "unsafe_svg",
        });
    }
    return { dir, path, byteSize, sha256: hash.digest("hex"), type, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
