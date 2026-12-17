import { env, loadConfig, refuseExampleSecret, setTogether } from "@forge/config";
import { z } from "zod";
import { defaultTrustedProxies, parseTrustedProxies } from "./forms/proxies";

const hostname = () =>
  z
    .string()
    .toLowerCase()
    .regex(
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/,
      {
        message: "Expected a hostname such as sites.example.com",
      },
    );

const schema = z
  .object({
    NODE_ENV: env.nodeEnv(),
    LOG_LEVEL: env.logLevel(),
    RENDERER_HOST: z.string().min(1).default("0.0.0.0"),
    RENDERER_PORT: env.port(3200),
    DATABASE_URL: env.postgresUrl(),
    S3_ENDPOINT: env.url(),
    S3_REGION: z.string().min(1).default("us-east-1"),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    S3_BUCKET: z.string().min(3),
    S3_FORCE_PATH_STYLE: env.boolean(true),
    SITES_DOMAIN: hostname().default("localhost"),
    PREVIEW_HOST: hostname().default("preview.localhost"),
    RENDERER_SLUG_HOSTS: env.boolean(false),
    API_INTERNAL_URL: env.url().default("http://localhost:3100"),
    STUDIO_ORIGIN: env
      .url()
      .default("http://localhost:5173")
      .transform((value) => new URL(value).origin),
    RENDERER_DOCUMENT_CACHE_MB: z.coerce.number().int().min(1).max(4096).default(64),
    RENDERER_PREVIEW_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(15_000),
    RENDERER_LIVE_TIMEOUT_MS: z.coerce.number().int().min(0).max(30_000).default(2000),
    FORMS_SIGNING_SECRET: z.string().min(32, "At least 32 characters"),
    FORMS_INTERNAL_TOKEN: z.string().min(32, "At least 32 characters"),
    TURNSTILE_SITE_KEY: z.string().min(1).max(200).optional(),
    RENDERER_TRUSTED_PROXIES: z
      .string()
      .default(defaultTrustedProxies)
      .transform((value, ctx) => {
        const parsed = parseTrustedProxies(value);
        if (!("problems" in parsed)) return parsed;
        for (const message of parsed.problems) ctx.addIssue({ code: "custom", message });
        return z.NEVER;
      }),
    CLIENT_IP_HEADER: env.headerName("x-real-ip"),
  })
  .superRefine((c, ctx) => {
    if (c.RENDERER_SLUG_HOSTS && c.NODE_ENV === "production")
      ctx.addIssue({
        code: "custom",
        path: ["RENDERER_SLUG_HOSTS"],
        message: "Slug hostnames are for development; they are refused in production",
      });
    setTogether(ctx, {
      S3_ACCESS_KEY_ID: c.S3_ACCESS_KEY_ID,
      S3_SECRET_ACCESS_KEY: c.S3_SECRET_ACCESS_KEY,
    });
    refuseExampleSecret(ctx, c.NODE_ENV, "FORMS_SIGNING_SECRET", c.FORMS_SIGNING_SECRET);
    refuseExampleSecret(ctx, c.NODE_ENV, "FORMS_INTERNAL_TOKEN", c.FORMS_INTERNAL_TOKEN);
  });

export type RendererConfig = ReturnType<typeof loadRendererConfig>;

export function loadRendererConfig(source?: Record<string, string | undefined>) {
  const c = loadConfig(schema, source);
  return {
    nodeEnv: c.NODE_ENV,
    logLevel: c.LOG_LEVEL,
    host: c.RENDERER_HOST,
    port: c.RENDERER_PORT,
    databaseUrl: c.DATABASE_URL,
    s3: {
      endpoint: c.S3_ENDPOINT,
      region: c.S3_REGION,
      keys:
        c.S3_ACCESS_KEY_ID && c.S3_SECRET_ACCESS_KEY
          ? { accessKeyId: c.S3_ACCESS_KEY_ID, secretAccessKey: c.S3_SECRET_ACCESS_KEY }
          : null,
      forcePathStyle: c.S3_FORCE_PATH_STYLE,
      bucket: c.S3_BUCKET,
    },
    sitesDomain: c.SITES_DOMAIN,
    previewHost: c.PREVIEW_HOST,
    slugHosts: c.RENDERER_SLUG_HOSTS,
    apiInternalUrl: c.API_INTERNAL_URL.replace(/\/+$/, ""),
    studioOrigin: c.STUDIO_ORIGIN,
    documentCacheBytes: c.RENDERER_DOCUMENT_CACHE_MB * 1024 * 1024,
    previewTimeoutMs: c.RENDERER_PREVIEW_TIMEOUT_MS,
    liveTimeoutMs: c.RENDERER_LIVE_TIMEOUT_MS,
    forms: {
      signingSecret: c.FORMS_SIGNING_SECRET,
      internalToken: c.FORMS_INTERNAL_TOKEN,
      turnstileSiteKey: c.TURNSTILE_SITE_KEY,
      trustedProxies: c.RENDERER_TRUSTED_PROXIES,
      clientIpHeader: c.CLIENT_IP_HEADER,
    },
  };
}
