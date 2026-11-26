import { env, loadConfig, refuseExampleSecret } from "@forge/config";
import { z } from "zod";

const MB = 1024 * 1024;

const bytes = (fallback: number) => z.coerce.number().int().min(1).default(fallback);

const portList = z
  .string()
  .default("")
  .transform((value, ctx) => {
    const ports: number[] = [];
    for (const part of value.split(",").map((p) => p.trim())) {
      if (part === "") continue;
      const port = Number(part);
      if (!Number.isInteger(port) || port < 1 || port > 65_535) {
        ctx.addIssue({ code: "custom", message: `Not a port: ${part}` });
        return z.NEVER;
      }
      ports.push(port);
    }
    return ports;
  });

const hostList = z
  .string()
  .default("localhost,127.0.0.1")
  .transform((value) =>
    value
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter((h) => h !== ""),
  );

const httpUrl = () => z.url({ protocol: /^https?$/ });

const trimSlashes = (url: string) => url.replace(/\/+$/, "");

/** The value in `.env.example`, which production refuses. */
const examplePreviewSecret = "dev-preview-signing-secret-change-me-0123456789";

const schema = z
  .object({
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
    PREVIEW_SIGNING_SECRET: z.string().min(32, "At least 32 characters"),
    PREVIEW_BASE_URL: z.url({ protocol: /^https?$/ }).default("http://preview.localhost:3200"),
    MEDIA_MAX_IMAGE_BYTES: bytes(25 * MB),
    MEDIA_MAX_DOCUMENT_BYTES: bytes(50 * MB),
    MEDIA_MAX_AUDIO_BYTES: bytes(50 * MB),
    MEDIA_MAX_VIDEO_BYTES: bytes(200 * MB),
    MEDIA_MAX_IMAGE_PIXELS: z.coerce.number().int().min(1).default(100_000_000),
    MEDIA_FETCH_TIMEOUT_MS: z.coerce.number().int().min(1000).default(20_000),
    MEDIA_FETCH_ALLOWED_PORTS: portList,
    MEDIA_FETCH_ALLOW_PRIVATE: env.boolean(false),
    STUDIO_URL: httpUrl().default("http://localhost:5173"),
    SITES_BASE_URL: httpUrl().default("http://localhost:3200"),
    MCP_PUBLIC_URL: httpUrl().optional(),
    MCP_ALLOWED_HOSTS: hostList,
    SCREENSHOT_URL: httpUrl().default("http://localhost:3400"),
    SCREENSHOT_TOKEN: z.string().min(32, "At least 32 characters").optional(),
    SCREENSHOT_PREVIEW_BASE_URL: httpUrl().optional(),
  })
  .superRefine((c, ctx) => {
    if (c.MEDIA_FETCH_ALLOW_PRIVATE && c.NODE_ENV !== "test")
      ctx.addIssue({
        code: "custom",
        path: ["MEDIA_FETCH_ALLOW_PRIVATE"],
        message: "may be true only when NODE_ENV is test",
      });
    if (
      c.NODE_ENV === "production" &&
      (c.PREVIEW_SIGNING_SECRET === examplePreviewSecret ||
        c.PREVIEW_SIGNING_SECRET.toLowerCase().includes("change-me"))
    )
      ctx.addIssue({
        code: "custom",
        path: ["PREVIEW_SIGNING_SECRET"],
        message: "is the example value; generate one with `openssl rand -hex 32`",
      });
    refuseExampleSecret(ctx, c.NODE_ENV, "SCREENSHOT_TOKEN", c.SCREENSHOT_TOKEN);
  });

export type ApiConfig = ReturnType<typeof loadApiConfig>;

export function loadApiConfig(source?: Record<string, string | undefined>) {
  const c = loadConfig(schema, source);
  const previewBaseUrl = trimSlashes(c.PREVIEW_BASE_URL);
  const mcpPublicUrl = c.MCP_PUBLIC_URL ?? `http://localhost:${c.API_PORT}/mcp`;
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
    preview: {
      signingSecret: c.PREVIEW_SIGNING_SECRET,
      baseUrl: previewBaseUrl,
    },
    studio: { url: trimSlashes(c.STUDIO_URL) },
    sitesBaseUrl: trimSlashes(c.SITES_BASE_URL),
    mcp: {
      publicUrl: mcpPublicUrl,
      allowedHosts: [...new Set([...c.MCP_ALLOWED_HOSTS, new URL(mcpPublicUrl).hostname])],
    },
    screenshot: c.SCREENSHOT_TOKEN
      ? {
          url: trimSlashes(c.SCREENSHOT_URL),
          token: c.SCREENSHOT_TOKEN,
          previewBaseUrl: trimSlashes(c.SCREENSHOT_PREVIEW_BASE_URL ?? previewBaseUrl),
        }
      : null,
    media: {
      maxBytes: {
        image: c.MEDIA_MAX_IMAGE_BYTES,
        document: c.MEDIA_MAX_DOCUMENT_BYTES,
        audio: c.MEDIA_MAX_AUDIO_BYTES,
        video: c.MEDIA_MAX_VIDEO_BYTES,
      },
      maxImagePixels: c.MEDIA_MAX_IMAGE_PIXELS,
      fetch: {
        timeoutMs: c.MEDIA_FETCH_TIMEOUT_MS,
        extraPorts: c.MEDIA_FETCH_ALLOWED_PORTS,
        allowPrivate: c.MEDIA_FETCH_ALLOW_PRIVATE,
      },
    },
  };
}
