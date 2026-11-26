import { env, loadConfig } from "@forge/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: env.nodeEnv(),
  LOG_LEVEL: env.logLevel(),
  API_HOST: z.string().min(1).default("0.0.0.0"),
  API_PORT: env.port(3100),
  DATABASE_URL: env.postgresUrl(),
  S3_ENDPOINT: env.url(),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_BUCKET: z.string().min(3),
  S3_FORCE_PATH_STYLE: env.boolean(true),
});

export type ApiConfig = ReturnType<typeof loadApiConfig>;

export function loadApiConfig(source?: Record<string, string | undefined>) {
  const c = loadConfig(schema, source);
  return {
    nodeEnv: c.NODE_ENV,
    logLevel: c.LOG_LEVEL,
    host: c.API_HOST,
    port: c.API_PORT,
    databaseUrl: c.DATABASE_URL,
    s3: {
      endpoint: c.S3_ENDPOINT,
      region: c.S3_REGION,
      accessKeyId: c.S3_ACCESS_KEY_ID,
      secretAccessKey: c.S3_SECRET_ACCESS_KEY,
      forcePathStyle: c.S3_FORCE_PATH_STYLE,
      bucket: c.S3_BUCKET,
    },
  };
}
