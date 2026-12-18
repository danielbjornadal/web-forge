import { loadConfigOrExit } from "@forge/config";
import { createDb, pingDatabase } from "@forge/db";
import { checkBucket, createS3Client } from "@forge/storage";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { loadApiConfig } from "./config";
import { createLogger } from "./logger";
import { addressLimiter } from "./middleware/rate-limit";
import { scheduleBookingJobs } from "./services/bookings/jobs";
import { cloudflareCustomHostnames } from "./services/cloudflare";
import { cloudflareManagedDns } from "./services/cloudflare-dns";
import { createRenderCache } from "./services/custom-render";
import { createDataFetcher } from "./services/data/fetcher";
import { knownTemplates, type ServiceDeps, systemClock } from "./services/deps";
import { dnsTxtResolver, startDomainPoller } from "./services/domains";
import { smtpMailer } from "./services/forms/mailer";
import { scheduleFormRetention } from "./services/forms/retention";
import { turnstileVerifier } from "./services/forms/turnstile";
import { s3MediaStorage } from "./services/media/storage";
import { actionLimiter } from "./services/rate-limit";
import { createSandboxClient } from "./services/sandbox";
import { scheduleScreenshotLinkCleanup } from "./services/screenshot-links";

const SHUTDOWN_TIMEOUT_MS = 10_000;

const config = loadConfigOrExit(() => loadApiConfig());
const logger = createLogger(config.logLevel);
const database = createDb(config.databaseUrl);
const s3 = createS3Client(config.s3);
const mailer = smtpMailer(config.forms.smtpUrl, config.forms.mailFrom);

const services: ServiceDeps = {
  db: database.db,
  storage: s3MediaStorage(s3, config.s3.bucket),
  logger,
  clock: systemClock,
  templates: knownTemplates,
  sites: config.sites,
  preview: config.preview,
  studio: config.studio,
  media: config.media,
  customSections: {
    sandbox: config.sandbox ? createSandboxClient(config.sandbox, { logger }) : null,
    cache: createRenderCache(),
  },
  data: createDataFetcher(config.data, { logger }),
  domains: {
    reservedDomains: config.domains.reservedDomains,
    cloudflare: config.domains.cloudflare
      ? cloudflareCustomHostnames(config.domains.cloudflare)
      : null,
    managedDns: config.domains.managedDns ? cloudflareManagedDns(config.domains.managedDns) : null,
    resolveTxt: dnsTxtResolver(),
  },
  mailer,
  bookings: config.bookings,
  screenshot: config.screenshot,
  limits: actionLimiter(),
};
const captcha = config.forms.turnstileSecretKey
  ? turnstileVerifier({ secretKey: config.forms.turnstileSecretKey, logger })
  : null;
const stopDomainPoller =
  services.domains.cloudflare || services.domains.managedDns ? startDomainPoller(services) : null;

const app = createApp({
  logger,
  readiness: {
    database: (signal) => pingDatabase(database.client, signal),
    storage: (signal) => checkBucket(s3, config.s3.bucket, signal),
  },
  services,
  auth: config.auth,
  limiter: addressLimiter({ burst: 600, windowMs: 60_000, clientIpHeader: config.clientIpHeader }),
  ...(config.studio.distDir ? { studioDistDir: config.studio.distDir } : {}),
  mcp: {
    allowedHosts: config.mcp.allowedHosts,
    sitesBaseUrl: config.sitesBaseUrl,
    screenshot: config.screenshot,
  },
  internal: {
    internalToken: config.forms.internalToken,
    live: services,
    db: database.db,
    clock: systemClock,
    logger,
    forms: { ipSalt: config.forms.ipSalt, rateLimits: config.forms.rateLimits },
    mailer,
    captcha,
    bookings: { ...services, ipSalt: config.forms.ipSalt, captcha },
  },
});

const stopBookingJobs = scheduleBookingJobs(services);
const stopScreenshotLinkCleanup = config.screenshot
  ? scheduleScreenshotLinkCleanup(services)
  : null;

const stopRetention = scheduleFormRetention({
  db: database.db,
  logger,
  retentionDays: config.forms.retentionDays,
});

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  logger.info(
    {
      address: info.address,
      port: info.port,
      mcp: config.mcp.publicUrl,
      screenshots: config.screenshot !== null,
      customSections: config.sandbox !== null,
      signIn: config.auth.providers.map((provider) => provider.id),
      customDomains: services.domains.cloudflare !== null,
      managedDns: services.domains.managedDns !== null,
      devLogin: config.auth.devLogin,
      studio: config.studio.distDir,
      turnstile: config.forms.turnstileSecretKey !== null,
    },
    "API listening",
  );
});

let shuttingDown = false;

async function stop() {
  stopRetention();
  stopBookingJobs();
  stopScreenshotLinkCleanup?.();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await stopDomainPoller?.();
  mailer.close();
  await database.close();
  s3.destroy();
}

function shutdown(signal: NodeJS.Signals) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "Shutting down");
  const force = setTimeout(() => {
    logger.error("Shutdown timed out");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  force.unref();
  stop().then(
    () => {
      logger.info("Stopped");
      process.exit(0);
    },
    (error: unknown) => {
      logger.error({ err: error }, "Shutdown failed");
      process.exit(1);
    },
  );
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
