import { loadConfigOrExit } from "@forge/config";
import { createDb, pingDatabase } from "@forge/db";
import { checkBucket, createS3Client } from "@forge/storage";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { buildAssets } from "./assets";
import { createBookingApi } from "./booking/api";
import { loadRendererConfig } from "./config";
import { createFormsApi } from "./forms/api";
import { createLogger } from "./logger";
import { createDbDocuments, createDbHostResolver } from "./sources/db";
import { createApiLiveSource } from "./sources/live-api";
import { createApiPreviewSource } from "./sources/preview-api";
import { createS3MediaStore } from "./sources/s3";

const SHUTDOWN_TIMEOUT_MS = 10_000;

const config = loadConfigOrExit(() => loadRendererConfig());
const logger = createLogger(config.logLevel);
const database = createDb(config.databaseUrl);
const s3 = createS3Client(config.s3);

const startedBuild = performance.now();
const assets = await buildAssets();
logger.info(
  {
    stylesheet: assets.stylesheet.path,
    script: assets.script.path,
    previewScript: assets.previewScript.path,
    bookingScript: assets.bookingScript.path,
    fonts: assets.fonts.length,
    ms: Math.round(performance.now() - startedBuild),
  },
  "Assets built",
);

const app = createApp({
  logger,
  hosts: createDbHostResolver(database.db, {
    sitesDomain: config.sitesDomain,
    slugHosts: config.slugHosts,
  }),
  documents: {
    ...createDbDocuments(database.db, { cacheBytes: config.documentCacheBytes }),
    ...createApiPreviewSource({
      apiUrl: config.apiInternalUrl,
      logger,
      timeoutMs: config.previewTimeoutMs,
    }),
  },
  live: createApiLiveSource({
    apiUrl: config.apiInternalUrl,
    token: config.forms.internalToken,
    logger,
    waitMs: config.liveTimeoutMs,
  }),
  media: createS3MediaStore(s3, config.s3.bucket),
  assets,
  readiness: {
    database: (signal) => pingDatabase(database.client, signal),
    storage: (signal) => checkBucket(s3, config.s3.bucket, signal),
  },
  previewHost: config.previewHost,
  sitesDomain: config.sitesDomain,
  studioOrigin: config.studioOrigin,
  https: config.nodeEnv === "production",
  forms: {
    signingSecret: config.forms.signingSecret,
    trustedProxies: config.forms.trustedProxies,
    clientIpHeader: config.forms.clientIpHeader,
    api: createFormsApi({
      apiUrl: config.apiInternalUrl,
      token: config.forms.internalToken,
      logger,
    }),
    ...(config.forms.turnstileSiteKey && { turnstileSiteKey: config.forms.turnstileSiteKey }),
  },
  bookings: {
    signingSecret: config.forms.signingSecret,
    trustedProxies: config.forms.trustedProxies,
    clientIpHeader: config.forms.clientIpHeader,
    api: createBookingApi({
      apiUrl: config.apiInternalUrl,
      token: config.forms.internalToken,
      logger,
    }),
  },
});

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  logger.info({ address: info.address, port: info.port }, "Renderer listening");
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
