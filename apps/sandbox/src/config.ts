import { availableParallelism } from "node:os";
import { env, loadConfig, refuseExampleSecret } from "@forge/config";
import { z } from "zod";
import type { ScriptLimits } from "./engine/script-types";

const int = (fallback: number, min: number, max = Number.MAX_SAFE_INTEGER) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

/** The API and the MCP tools state these to agents. */
const scriptLimits: ScriptLimits = {
  totalMs: 45_000,
  computeMs: 2_000,
  memoryMb: 64,
  maxResultChars: 64_000,
};

const schema = z
  .object({
    NODE_ENV: env.nodeEnv(),
    LOG_LEVEL: env.logLevel(),
    SANDBOX_HOST: z.string().min(1).default("0.0.0.0"),
    SANDBOX_PORT: env.port(3300),
    SANDBOX_TOKEN: z.string().min(32, "At least 32 characters"),
    SANDBOX_WORKERS: int(Math.min(4, availableParallelism()), 1, 64),
    SANDBOX_QUEUE: int(32, 1, 10_000),
    SANDBOX_RENDER_TIMEOUT_MS: int(250, 10, 60_000),
    SANDBOX_RENDER_MEMORY_MB: int(64, 8, 2048),
    SANDBOX_MAX_OUTPUT_BYTES: int(512 * 1024, 1024, 64 * 1024 * 1024),
    SANDBOX_COMPILE_TIMEOUT_MS: int(10_000, 1000, 600_000),
    SANDBOX_RECYCLE_AFTER: int(1000, 1),
    SANDBOX_SCRIPT_WORKERS: int(4, 1, 64),
  })
  .superRefine((c, ctx) => {
    refuseExampleSecret(ctx, c.NODE_ENV, "SANDBOX_TOKEN", c.SANDBOX_TOKEN);
  });

export type SandboxConfig = ReturnType<typeof loadSandboxConfig>;

export function loadSandboxConfig(source?: Record<string, string | undefined>) {
  const c = loadConfig(schema, source);
  return {
    nodeEnv: c.NODE_ENV,
    logLevel: c.LOG_LEVEL,
    host: c.SANDBOX_HOST,
    port: c.SANDBOX_PORT,
    token: c.SANDBOX_TOKEN,
    pool: {
      workers: c.SANDBOX_WORKERS,
      maxQueue: c.SANDBOX_QUEUE,
      recycleAfter: c.SANDBOX_RECYCLE_AFTER,
      limits: {
        timeoutMs: c.SANDBOX_RENDER_TIMEOUT_MS,
        memoryMb: c.SANDBOX_RENDER_MEMORY_MB,
        maxOutputBytes: c.SANDBOX_MAX_OUTPUT_BYTES,
      },
    },
    compileTimeoutMs: c.SANDBOX_COMPILE_TIMEOUT_MS,
    scripts: { workers: c.SANDBOX_SCRIPT_WORKERS, limits: scriptLimits },
  };
}
