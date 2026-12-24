import { loadConfigOrExit } from "@forge/config";
import { siteStylesheet } from "@forge/kit";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { createCompiler } from "./compile/compiler";
import { loadSandboxConfig } from "./config";
import { createRenderPool } from "./engine/pool";
import { buildPrelude } from "./engine/prelude";
import { createScriptRunner } from "./engine/script-runner";
import { createLogger } from "./logger";

const SHUTDOWN_TIMEOUT_MS = 10_000;

const config = loadConfigOrExit(() => loadSandboxConfig());
const logger = createLogger(config.logLevel);

const started = Date.now();
const prelude = await buildPrelude();
logger.info({ bytes: prelude.length, ms: Date.now() - started }, "Prelude built");

const pool = createRenderPool({ prelude, ...config.pool });
const compiler = createCompiler({
  siteStylesheet,
  pool,
  timeoutMs: config.compileTimeoutMs,
  maxQueue: config.pool.maxQueue,
  logger,
});

const scripts = createScriptRunner(config.scripts);

const app = createApp({ token: config.token, logger, pool, compiler, scripts });

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  logger.info(
    { address: info.address, port: info.port, workers: config.pool.workers },
    "Sandbox listening",
  );
});

let shuttingDown = false;

async function stop() {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await Promise.all([compiler.close(), pool.close(), scripts.close()]);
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
