import { loadConfigOrExit } from "@forge/config";
import { createDb, pingDatabase } from "@forge/db";
import { checkBucket, createS3Client } from "@forge/storage";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { loadApiConfig } from "./config";
import { createLogger } from "./logger";
import { addressLimiter } from "./middleware/rate-limit";
import { scheduleAttention } from "./services/attention/report";
import { scheduleBookingJobs } from "./services/bookings/jobs";
import { createRenderCache } from "./services/custom-render";
import { createDataFetcher } from "./services/data/fetcher";
import { knownTemplates, type ServiceDeps, systemClock } from "./services/deps";
import { dnsTxtResolver, startDomainPoller } from "./services/domains";
import { checkPlans } from "./services/entitlements";
import { smtpMailer } from "./services/forms/mailer";
import { scheduleFormRetention } from "./services/forms/retention";
import { turnstileVerifier } from "./services/forms/turnstile";
import { startMailWorker } from "./services/mail/queue";
import { nodeFetchTransport } from "./services/media/fetch-url";
import { s3MediaStorage } from "./services/media/storage";
import { actionLimiter } from "./services/rate-limit";
import { createSandboxClient } from "./services/sandbox";
import { scheduleScreenshotLinkCleanup } from "./services/screenshot-links";

const SHUTDOWN_TIMEOUT_MS = 10_000;

const config = loadConfigOrExit(() => loadApiConfig());
const logger = createLogger(config.logLevel);
const database = createDb(config.databaseUrl);
if (config.plans)
  await checkPlans(database.db, config.plans).then(
    ({ unnamed }) => {
      if (unnamed.length > 0)
        logger.info(
          { modules: unnamed },
          "No plan names these modules, so they come as extras only",
        );
    },
    (error: unknown) => {
      logger.fatal({ err: error }, "The plans do not fit the sites");
      process.exit(1);
    },
  );
const s3 = createS3Client(config.s3);
const mailer = smtpMailer(config.forms.smtpUrl, config.forms.mailFrom);
const mail = startMailWorker({ db: database.db, mailer, logger, clock: systemClock });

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
    dnsTarget: config.domains.dnsTarget,
    resolveTxt: dnsTxtResolver(),
  },
  plans: config.plans,
  mail,
  bookings: config.bookings,
  screenshot: config.screenshot,
  limits: actionLimiter(),
};
const captcha = config.forms.turnstileSecretKey
  ? turnstileVerifier({ secretKey: config.forms.turnstileSecretKey, logger })
  : null;
const stopDomainPoller = startDomainPoller(services);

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
    screenshot: config.screenshot,
  },
  internal: {
    internalToken: config.forms.internalToken,
    live: services,
    db: database.db,
    clock: systemClock,
    logger,
    forms: { ipSalt: config.forms.ipSalt, rateLimits: config.forms.rateLimits },
    plans: config.plans,
    mail,
    captcha,
    bookings: { ...services, ipSalt: config.forms.ipSalt, captcha },
  },
});

const stopBookingJobs = scheduleBookingJobs(services);
// Sites answer on https domains only in a deployment; in development there is nothing to check.
const stopAttention = config.sitesBaseUrl.startsWith("https://")
  ? scheduleAttention({
      ...services,
      transport: nodeFetchTransport,
      allowPrivate: config.media.fetch.allowPrivate,
      recipients: config.auth.platformAdminEmails,
    })
  : null;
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
      domainsDnsTarget: services.domains.dnsTarget,
      devLogin: config.auth.devLogin,
      studio: config.studio.distDir,
      turnstile: config.forms.turnstileSecretKey !== null,
      plans: config.plans && Object.keys(config.plans.plans),
    },
    "API listening",
  );
});

let shuttingDown = false;

async function stop() {
  const mailStopped = mail.stop();
  stopRetention();
  stopBookingJobs();
  stopAttention?.();
  stopScreenshotLinkCleanup?.();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await stopDomainPoller();
  await mailStopped;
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
