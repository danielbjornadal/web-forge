import { loadConfigOrExit } from "@forge/config";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { loadScreenshotConfig } from "./config";
import { createLogger } from "./logger";
import { PlaywrightShooter } from "./playwright-shooter";

const SHUTDOWN_TIMEOUT_MS = 10_000;

const config = loadConfigOrExit(() => loadScreenshotConfig());
const logger = createLogger(config.logLevel);
const shooter = new PlaywrightShooter(config, logger);

if (config.chromium.noSandbox)
  logger.warn(
    "Chromium runs without its sandbox (SCREENSHOT_CHROMIUM_NO_SANDBOX=true): a page that exploits the renderer reaches this container",
  );

try {
  await shooter.start();
} catch (error) {
  logger.fatal({ err: error }, "The browser did not start");
  await shooter.close();
  process.exit(1);
}

const app = createApp({ config, shooter, logger });

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  logger.info({ address: info.address, port: info.port }, "Screenshot service listening");
});

let shuttingDown = false;

async function stop() {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await shooter.close();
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
