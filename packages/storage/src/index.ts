import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";

export type S3Settings = {
  endpoint: string;
  region: string;
  /**
   * Static keys; null leaves the credentials to the AWS SDK's default chain, such as EKS Pod
   * Identity or an instance role.
   */
  keys: { accessKeyId: string; secretAccessKey: string } | null;
  /** RustFS and other self-hosted S3 servers need path-style addressing. */
  forcePathStyle: boolean;
};

export function createS3Client(settings: S3Settings): S3Client {
  return new S3Client({
    endpoint: settings.endpoint,
    region: settings.region,
    forcePathStyle: settings.forcePathStyle,
    ...(settings.keys && { credentials: settings.keys }),
  });
}

/** Resolves when the bucket exists and the credentials may use it; rejects otherwise. */
export async function checkBucket(
  client: S3Client,
  bucket: string,
  signal?: AbortSignal,
): Promise<void> {
  await client.send(new HeadBucketCommand({ Bucket: bucket }), { abortSignal: signal });
}
