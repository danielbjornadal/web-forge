import { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3";

export type StoredObject = { body: Readable; contentType?: string; contentLength?: number };

/** Where media files live: an S3 bucket in production, memory in tests. */
export type MediaStorage = {
  put(
    key: string,
    body: Readable | Uint8Array,
    meta: { contentType: string; contentLength: number },
  ): Promise<void>;
  /** The object, or null when there is none under the key. */
  get(key: string): Promise<StoredObject | null>;
  /** Deletes the objects; keys without an object are skipped. */
  delete(keys: readonly string[]): Promise<void>;
  /** The keys of every object whose key starts with `prefix`. */
  list(prefix: string): Promise<string[]>;
};

/**
 * The folder of a media item's files, `sites/<siteId>/media/<mediaId>`; a rebuild of the
 * files (`build`) gets a folder of its own below it, so it never overwrites files that
 * published snapshots refer to.
 */
function mediaFolder(siteId: string, mediaId: string, build: string | undefined): string {
  const folder = `sites/${siteId}/media/${mediaId}`;
  return build ? `${folder}/${build}` : folder;
}

/** `sites/<siteId>/media/<mediaId>[/<build>]/original.<ext>` */
export function originalKey(siteId: string, mediaId: string, ext: string, build?: string): string {
  return `${mediaFolder(siteId, mediaId, build)}/original.${ext}`;
}

/** `sites/<siteId>/media/<mediaId>[/<build>]/w<width>.<format>` */
export function variantKey(
  siteId: string,
  mediaId: string,
  width: number,
  format: string,
  build?: string,
): string {
  return `${mediaFolder(siteId, mediaId, build)}/w${width}.${format}`;
}

export function s3MediaStorage(client: S3Client, bucket: string): MediaStorage {
  return {
    async put(key, body, meta) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: meta.contentType,
          ContentLength: meta.contentLength,
        }),
      );
    },
    async get(key) {
      try {
        const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        if (!out.Body) return null;
        return {
          body: out.Body as Readable,
          ...(out.ContentType !== undefined && { contentType: out.ContentType }),
          ...(out.ContentLength !== undefined && { contentLength: out.ContentLength }),
        };
      } catch (error) {
        const name = (error as { name?: string }).name;
        if (name === "NoSuchKey" || name === "NotFound") return null;
        throw error;
      }
    },
    async delete(keys) {
      for (const key of keys)
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
    async list(prefix) {
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }),
        );
        for (const object of page.Contents ?? []) if (object.Key) keys.push(object.Key);
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
      return keys;
    },
  };
}

/** Objects in memory, for tests. */
export function memoryMediaStorage(): MediaStorage & { objects: Map<string, StoredBytes> } {
  const objects = new Map<string, StoredBytes>();
  return {
    objects,
    async put(key, body, meta) {
      const chunks: Buffer[] = [];
      if (body instanceof Uint8Array) chunks.push(Buffer.from(body));
      else for await (const chunk of body) chunks.push(Buffer.from(chunk as Uint8Array));
      objects.set(key, { bytes: Buffer.concat(chunks), contentType: meta.contentType });
    },
    async get(key) {
      const object = objects.get(key);
      if (!object) return null;
      return {
        body: Readable.from([object.bytes]),
        contentType: object.contentType,
        contentLength: object.bytes.length,
      };
    },
    async delete(keys) {
      for (const key of keys) objects.delete(key);
    },
    async list(prefix) {
      return [...objects.keys()].filter((key) => key.startsWith(prefix));
    },
  };
}

type StoredBytes = { bytes: Buffer; contentType: string };
