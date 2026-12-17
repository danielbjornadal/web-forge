import { createHmac } from "node:crypto";
import { resolve } from "node:path";
import { env, loadConfig, refuseExampleSecret, setTogether } from "@forge/config";
import { z } from "zod";
import { googleEndpoints } from "./auth/oidc";
import type { AuthSettings, ProviderSettings } from "./auth/settings";
import type { CloudflareSettings } from "./services/cloudflare";
import type { ManagedDnsSettings } from "./services/cloudflare-dns";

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

const emailList = z
  .string()
  .default("")
  .transform((value) =>
    value
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e !== ""),
  );

const httpUrl = () => z.url({ protocol: /^https?$/ });

const mailbox = /^(?:[^<>\r\n]*<[^\s@<>]+@[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+)$/;

const trimSlashes = (url: string) => url.replace(/\/+$/, "");

/** The key booking links are signed with, derived from `SESSION_SECRET`. */
export function bookingLinkSecret(sessionSecret: string): string {
  return createHmac("sha256", sessionSecret).update("booking-links").digest("hex");
}

/** The value in `.env.example`, which production refuses. */
const examplePreviewSecret = "dev-preview-signing-secret-change-me-0123456789";

const hostnamePattern =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const hostnameField = (example: string) =>
  z
    .string()
    .toLowerCase()
    .regex(hostnamePattern, `Expected a hostname such as ${example}`)
    .optional();

/** The variables of Cloudflare for SaaS and of managed DNS, read by the API and the `forge` CLI. */
const cloudflareFields = {
  NODE_ENV: env.nodeEnv(),
  CLOUDFLARE_API_TOKEN: z.string().min(1).optional(),
  CLOUDFLARE_ZONE_ID: z
    .string()
    .regex(/^[0-9a-f]{32}$/, "Expected the zone's 32-character id")
    .optional(),
  CLOUDFLARE_CNAME_TARGET: hostnameField("customers.sites.example.com"),
  CLOUDFLARE_DNS_API_TOKEN: z.string().min(1).optional(),
  CLOUDFLARE_DNS_TARGET: hostnameField("<tunnel id>.cfargotunnel.com"),
  CLOUDFLARE_API_BASE: httpUrl().default("https://api.cloudflare.com/client/v4"),
};

/** Each group is set in full or not at all. */
const cloudflareGroups = [
  ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ZONE_ID", "CLOUDFLARE_CNAME_TARGET"],
  ["CLOUDFLARE_DNS_API_TOKEN", "CLOUDFLARE_DNS_TARGET"],
] as const;

type CloudflareValues = z.output<z.ZodObject<typeof cloudflareFields>>;

function checkCloudflare(c: CloudflareValues, ctx: z.RefinementCtx) {
  for (const names of cloudflareGroups) {
    const missing = names.filter((name) => c[name] === undefined);
    if (missing.length > 0 && missing.length < names.length)
      for (const name of missing)
        ctx.addIssue({
          code: "custom",
          path: [name],
          message: `must be set together with ${names.filter((n) => n !== name).join(" and ")}`,
        });
  }
  refuseExampleSecret(ctx, c.NODE_ENV, "CLOUDFLARE_API_TOKEN", c.CLOUDFLARE_API_TOKEN);
  refuseExampleSecret(ctx, c.NODE_ENV, "CLOUDFLARE_DNS_API_TOKEN", c.CLOUDFLARE_DNS_API_TOKEN);
}

function cloudflareSettings(c: CloudflareValues): CloudflareSettings | null {
  if (!c.CLOUDFLARE_API_TOKEN || !c.CLOUDFLARE_ZONE_ID || !c.CLOUDFLARE_CNAME_TARGET) return null;
  return {
    apiToken: c.CLOUDFLARE_API_TOKEN,
    zoneId: c.CLOUDFLARE_ZONE_ID,
    cnameTarget: c.CLOUDFLARE_CNAME_TARGET,
    apiBase: trimSlashes(c.CLOUDFLARE_API_BASE),
  };
}

function managedDnsSettings(c: CloudflareValues): ManagedDnsSettings | null {
  if (!c.CLOUDFLARE_DNS_API_TOKEN || !c.CLOUDFLARE_DNS_TARGET) return null;
  return {
    apiToken: c.CLOUDFLARE_DNS_API_TOKEN,
    target: c.CLOUDFLARE_DNS_TARGET,
    apiBase: trimSlashes(c.CLOUDFLARE_API_BASE),
  };
}

/** The Cloudflare settings of custom domains alone, for the `forge` CLI; each null when unset. */
export function loadDomainConfig(source?: Record<string, string | undefined>): {
  cloudflare: CloudflareSettings | null;
  managedDns: ManagedDnsSettings | null;
} {
  const c = loadConfig(z.object(cloudflareFields).superRefine(checkCloudflare), source);
  return { cloudflare: cloudflareSettings(c), managedDns: managedDnsSettings(c) };
}

const domainList = z
  .string()
  .default("")
  .transform((value, ctx) => {
    const list: string[] = [];
    for (const part of value.split(",").map((d) => d.trim().toLowerCase().replace(/\.$/, ""))) {
      if (part === "") continue;
      if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(part)) {
        ctx.addIssue({ code: "custom", message: `Not a domain: ${part}` });
        return z.NEVER;
      }
      list.push(part);
    }
    return list;
  });

const slugList = z
  .string()
  .default("")
  .transform((value, ctx) => {
    const list: string[] = [];
    for (const part of value.split(",").map((s) => s.trim().toLowerCase())) {
      if (part === "") continue;
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(part)) {
        ctx.addIssue({ code: "custom", message: `Not a slug: ${part}` });
        return z.NEVER;
      }
      list.push(part);
    }
    return list;
  });

/** The label right below `sitesHost` of each hostname under it: `forge` of `forge.bjornadal.no`. */
function labelsUnder(sitesHost: string, hostnames: readonly (string | undefined)[]): string[] {
  const suffix = `.${sitesHost}`;
  return hostnames.flatMap((hostname) => {
    if (!hostname?.endsWith(suffix)) return [];
    const label = hostname.slice(0, -suffix.length).split(".").pop();
    return label ? [label] : [];
  });
}

const schema = z
  .object({
    LOG_LEVEL: env.logLevel(),
    API_HOST: z.string().min(1).default("0.0.0.0"),
    API_PORT: env.port(3100),
    CLIENT_IP_HEADER: env.headerName("x-real-ip"),
    DATABASE_URL: env.postgresUrl(),
    S3_ENDPOINT: env.url(),
    S3_REGION: z.string().min(1).default("us-east-1"),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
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
    DATA_FETCH_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30_000).default(20_000),
    DATA_FETCH_MAX_BYTES: bytes(1024 * 1024),
    STUDIO_URL: httpUrl().default("http://localhost:5173"),
    SITES_BASE_URL: httpUrl().default("http://localhost:3200"),
    SITES_RESERVED_SLUGS: slugList,
    MCP_PUBLIC_URL: httpUrl().optional(),
    MCP_ALLOWED_HOSTS: hostList,
    SCREENSHOT_URL: httpUrl().default("http://localhost:3400"),
    SCREENSHOT_TOKEN: z.string().min(32, "At least 32 characters").optional(),
    SCREENSHOT_PREVIEW_BASE_URL: httpUrl().optional(),
    SANDBOX_URL: httpUrl().default("http://localhost:3300"),
    SANDBOX_TOKEN: z.string().min(32, "At least 32 characters").optional(),
    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
    AUTH_CALLBACK_URL: httpUrl().optional(),
    OIDC_ISSUER: z.url({ protocol: /^https$/ }).optional(),
    OIDC_CLIENT_ID: z.string().min(1).optional(),
    OIDC_CLIENT_SECRET: z.string().min(1).optional(),
    OIDC_NAME: z.string().trim().min(1).max(60).default("Single sign-on"),
    OIDC_SCOPES: z
      .string()
      .trim()
      .default("openid email profile")
      .refine((value) => value.split(/\s+/).includes("openid"), "must contain openid"),
    OIDC_REQUIRE_VERIFIED_EMAIL: env.boolean(true),
    SESSION_SECRET: z.string().min(32, "At least 32 characters"),
    PLATFORM_ADMIN_EMAILS: emailList,
    AUTH_DEV_LOGIN: env.boolean(false),
    STUDIO_DIST_DIR: z.string().min(1).optional(),
    FORMS_INTERNAL_TOKEN: z.string().min(32, "At least 32 characters"),
    FORMS_IP_SALT: z.string().min(32, "At least 32 characters"),
    FORMS_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(180),
    FORMS_RATE_LIMIT_PER_IP: z.coerce.number().int().min(1).default(5),
    FORMS_RATE_LIMIT_PER_SITE: z.coerce.number().int().min(1).default(100),
    BOOKINGS_RETENTION_DAYS: z.coerce.number().int().min(30).max(3650).default(730),
    BOOKINGS_RATE_LIMIT_PER_IP: z.coerce.number().int().min(1).default(5),
    BOOKINGS_RATE_LIMIT_PER_SITE: z.coerce.number().int().min(1).default(100),
    SMTP_URL: z.url({ protocol: /^smtps?$/ }),
    MAIL_FROM: z
      .string()
      .max(200)
      .regex(mailbox, "Expected an address such as Web Forge <no-reply@example.com>"),
    TURNSTILE_SECRET_KEY: z.string().min(1).max(200).optional(),
    DOMAINS_RESERVED: domainList,
    ...cloudflareFields,
  })
  .superRefine((c, ctx) => {
    checkCloudflare(c, ctx);
    if ((c.GOOGLE_CLIENT_ID === undefined) !== (c.GOOGLE_CLIENT_SECRET === undefined))
      ctx.addIssue({
        code: "custom",
        path: [c.GOOGLE_CLIENT_ID === undefined ? "GOOGLE_CLIENT_ID" : "GOOGLE_CLIENT_SECRET"],
        message: "must be set together with the other of GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET",
      });
    setTogether(ctx, {
      OIDC_ISSUER: c.OIDC_ISSUER,
      OIDC_CLIENT_ID: c.OIDC_CLIENT_ID,
      OIDC_CLIENT_SECRET: c.OIDC_CLIENT_SECRET,
    });
    setTogether(ctx, {
      S3_ACCESS_KEY_ID: c.S3_ACCESS_KEY_ID,
      S3_SECRET_ACCESS_KEY: c.S3_SECRET_ACCESS_KEY,
    });
    refuseExampleSecret(ctx, c.NODE_ENV, "OIDC_CLIENT_SECRET", c.OIDC_CLIENT_SECRET);
    if (c.AUTH_DEV_LOGIN && c.NODE_ENV !== "development")
      ctx.addIssue({
        code: "custom",
        path: ["AUTH_DEV_LOGIN"],
        message: "may be true only when NODE_ENV is development",
      });
    refuseExampleSecret(ctx, c.NODE_ENV, "SESSION_SECRET", c.SESSION_SECRET);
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
    refuseExampleSecret(ctx, c.NODE_ENV, "SANDBOX_TOKEN", c.SANDBOX_TOKEN);
    refuseExampleSecret(ctx, c.NODE_ENV, "FORMS_INTERNAL_TOKEN", c.FORMS_INTERNAL_TOKEN);
    refuseExampleSecret(ctx, c.NODE_ENV, "FORMS_IP_SALT", c.FORMS_IP_SALT);
  });

export type ApiConfig = ReturnType<typeof loadApiConfig>;

export function loadApiConfig(source?: Record<string, string | undefined>) {
  const c = loadConfig(schema, source);
  const previewBaseUrl = trimSlashes(c.PREVIEW_BASE_URL);
  const mcpPublicUrl = c.MCP_PUBLIC_URL ?? `http://localhost:${c.API_PORT}/mcp`;
  const studioUrl = trimSlashes(c.STUDIO_URL);
  const sitesUrl = new URL(c.SITES_BASE_URL);
  const providers: ProviderSettings[] = [];
  if (c.GOOGLE_CLIENT_ID && c.GOOGLE_CLIENT_SECRET)
    providers.push({
      id: "google",
      name: "Google",
      clientId: c.GOOGLE_CLIENT_ID,
      clientSecret: c.GOOGLE_CLIENT_SECRET,
      redirectUri: c.AUTH_CALLBACK_URL ?? `${studioUrl}/auth/google/callback`,
      scopes: "openid email profile",
      requireVerifiedEmail: true,
      endpoints: googleEndpoints,
      authorizationParams: { prompt: "select_account" },
    });
  if (c.OIDC_ISSUER && c.OIDC_CLIENT_ID && c.OIDC_CLIENT_SECRET)
    providers.push({
      id: "oidc",
      name: c.OIDC_NAME,
      clientId: c.OIDC_CLIENT_ID,
      clientSecret: c.OIDC_CLIENT_SECRET,
      redirectUri: `${studioUrl}/auth/oidc/callback`,
      scopes: c.OIDC_SCOPES.split(/\s+/).join(" "),
      requireVerifiedEmail: c.OIDC_REQUIRE_VERIFIED_EMAIL,
      endpoints: { discover: c.OIDC_ISSUER },
    });
  const auth: AuthSettings = {
    sessionSecret: c.SESSION_SECRET,
    platformAdminEmails: c.PLATFORM_ADMIN_EMAILS,
    devLogin: c.AUTH_DEV_LOGIN,
    secureCookies: c.NODE_ENV === "production",
    studioOrigin: new URL(studioUrl).origin,
    providers,
  };
  return {
    nodeEnv: c.NODE_ENV,
    logLevel: c.LOG_LEVEL,
    host: c.API_HOST,
    port: c.API_PORT,
    clientIpHeader: c.CLIENT_IP_HEADER,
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
    preview: {
      signingSecret: c.PREVIEW_SIGNING_SECRET,
      baseUrl: previewBaseUrl,
    },
    studio: {
      url: studioUrl,
      distDir: c.STUDIO_DIST_DIR === undefined ? null : resolve(c.STUDIO_DIST_DIR),
    },
    auth,
    sitesBaseUrl: trimSlashes(c.SITES_BASE_URL),
    sites: {
      domain: new URL(c.SITES_BASE_URL).hostname,
      urlTemplate: `${sitesUrl.protocol}//{hostLabel}.${sitesUrl.host}`,
      reservedSlugs: [
        ...new Set([
          ...c.SITES_RESERVED_SLUGS,
          ...labelsUnder(new URL(c.SITES_BASE_URL).hostname, [
            new URL(studioUrl).hostname,
            new URL(previewBaseUrl).hostname,
            new URL(mcpPublicUrl).hostname,
            c.CLOUDFLARE_CNAME_TARGET,
          ]),
        ]),
      ],
    },
    domains: {
      reservedDomains: [
        ...new Set([
          new URL(studioUrl).hostname,
          new URL(previewBaseUrl).hostname,
          new URL(mcpPublicUrl).hostname,
          ...(c.CLOUDFLARE_CNAME_TARGET ? [c.CLOUDFLARE_CNAME_TARGET] : []),
          ...c.DOMAINS_RESERVED,
        ]),
      ],
      cloudflare: cloudflareSettings(c),
      managedDns: managedDnsSettings(c),
    },
    mcp: {
      publicUrl: mcpPublicUrl,
      allowedHosts: [...new Set([...c.MCP_ALLOWED_HOSTS, new URL(mcpPublicUrl).hostname])],
    },
    screenshot: c.SCREENSHOT_TOKEN
      ? {
          url: trimSlashes(c.SCREENSHOT_URL),
          token: c.SCREENSHOT_TOKEN,
          previewBaseUrl: trimSlashes(c.SCREENSHOT_PREVIEW_BASE_URL ?? previewBaseUrl),
          linkBaseUrl: new URL("v1/screenshots/", trimSlashes(mcpPublicUrl)).href,
        }
      : null,
    sandbox: c.SANDBOX_TOKEN ? { url: trimSlashes(c.SANDBOX_URL), token: c.SANDBOX_TOKEN } : null,
    forms: {
      internalToken: c.FORMS_INTERNAL_TOKEN,
      ipSalt: c.FORMS_IP_SALT,
      retentionDays: c.FORMS_RETENTION_DAYS,
      rateLimits: { perIp: c.FORMS_RATE_LIMIT_PER_IP, perSite: c.FORMS_RATE_LIMIT_PER_SITE },
      smtpUrl: c.SMTP_URL,
      mailFrom: c.MAIL_FROM,
      turnstileSecretKey: c.TURNSTILE_SECRET_KEY ?? null,
    },
    bookings: {
      retentionDays: c.BOOKINGS_RETENTION_DAYS,
      sitesBaseUrl: trimSlashes(c.SITES_BASE_URL),
      linkSecret: bookingLinkSecret(c.SESSION_SECRET),
      rateLimits: {
        perIp: c.BOOKINGS_RATE_LIMIT_PER_IP,
        perSite: c.BOOKINGS_RATE_LIMIT_PER_SITE,
      },
    },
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
    data: {
      timeoutMs: c.DATA_FETCH_TIMEOUT_MS,
      maxBytes: c.DATA_FETCH_MAX_BYTES,
      extraPorts: c.MEDIA_FETCH_ALLOWED_PORTS,
      allowPrivate: c.MEDIA_FETCH_ALLOW_PRIVATE,
    },
  };
}
