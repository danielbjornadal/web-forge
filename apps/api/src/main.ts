import { loadConfigOrExit } from "@forge/config";
import { createDb, pingDatabase } from "@forge/db";
import { checkBucket, createS3Client } from "@forge/storage";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { loadApiConfig } from "./config";
import { createLogger } from "./logger";
import { createRenderCache } from "./services/custom-render";
import { knownTemplates, systemClock } from "./services/deps";
import { s3MediaStorage } from "./services/media/storage";
import { createSandboxClient } from "./services/sandbox";

const SHUTDOWN_TIMEOUT_MS = 10_000;

const config = loadConfigOrExit(() => loadApiConfig());
const logger = createLogger(config.logLevel);
const database = createDb(config.databaseUrl);
const s3 = createS3Client(config.s3);

const app = createApp({
  logger,
  readiness: {
    database: (signal) => pingDatabase(database.client, signal),
    storage: (signal) => checkBucket(s3, config.s3.bucket, signal),
  },
  services: {
    db: database.db,
    storage: s3MediaStorage(s3, config.s3.bucket),
    logger,
    clock: systemClock,
    templates: knownTemplates,
    preview: config.preview,
    studio: config.studio,
    media: config.media,
    customSections: {
      sandbox: config.sandbox ? createSandboxClient(config.sandbox, { logger }) : null,
      cache: createRenderCache(),
    },
  },
  auth: config.auth,
  ...(config.studio.distDir ? { studioDistDir: config.studio.distDir } : {}),
  mcp: {
    allowedHosts: config.mcp.allowedHosts,
    sitesBaseUrl: config.sitesBaseUrl,
    screenshot: config.screenshot,
  },
});

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  logger.info(
    {
      address: info.address,
      port: info.port,
      mcp: config.mcp.publicUrl,
      screenshots: config.screenshot !== null,
      customSections: config.sandbox !== null,
      googleSignIn: config.auth.google !== null,
      devLogin: config.auth.devLogin,
      studio: config.studio.distDir,
    },
    "API listening",
  );
});

let shuttingDown = false;

async function stop() {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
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
