import { GetObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import type { MediaStore } from "../sources";

/** Objects of the media bucket, streamed from S3. */
export function createS3MediaStore(client: S3Client, bucket: string): MediaStore {
  return {
    async get(key, range) {
      try {
        const object = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: key, Range: range }),
        );
        if (!object.Body) return { kind: "missing" };
        return {
          kind: "found",
          body: object.Body.transformToWebStream() as ReadableStream<Uint8Array>,
          contentLength: object.ContentLength,
          contentRange: object.ContentRange,
          etag: object.ETag,
        };
      } catch (error) {
        const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata
          ?.httpStatusCode;
        if (status === 404) return { kind: "missing" };
        if (status === 416) return { kind: "unsatisfiable-range" };
        throw error;
      }
    },
  };
}
