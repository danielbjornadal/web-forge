import { env, loadConfig, refuseExampleSecret } from "@forge/config";
import { z } from "zod";
import { parseAllowedPrefixes, parseSharedPaths } from "./allow-list";

const integer = (min: number, max: number, fallback: number) =>
  z.coerce.number().int().min(min).max(max).default(fallback);

const list = <T>(parse: (value: string) => T) =>
  z.string().transform((value, ctx) => {
    try {
      return parse(value);
    } catch (error) {
      ctx.addIssue({ code: "custom", message: (error as Error).message });
      return z.NEVER;
    }
  });

const schema = z
  .object({
    NODE_ENV: env.nodeEnv(),
    LOG_LEVEL: env.logLevel(),
    SCREENSHOT_HOST: z.string().min(1).default("0.0.0.0"),
    SCREENSHOT_PORT: env.port(3400),
    SCREENSHOT_TOKEN: z.string().min(32, "must be at least 32 characters"),
    SCREENSHOT_ALLOWED_PREFIXES: list(parseAllowedPrefixes),
    SCREENSHOT_SHARED_PATHS: list(parseSharedPaths).default(["/_forge/assets/"]),
    SCREENSHOT_CONCURRENCY: integer(1, 32, 2),
    SCREENSHOT_QUEUE_SIZE: integer(0, 1000, 8),
    SCREENSHOT_TIMEOUT_MS: integer(1000, 120_000, 15_000),
    SCREENSHOT_MAX_HEIGHT: integer(320, 50_000, 12_000),
    SCREENSHOT_MAX_BYTES: integer(100_000, 200 * 1024 * 1024, 20 * 1024 * 1024),
    SCREENSHOT_RECYCLE_AFTER: integer(1, 1_000_000, 200),
    SCREENSHOT_CHROMIUM_NO_SANDBOX: env.boolean(false),
    SCREENSHOT_ALLOW_UNSANDBOXED_IN_PRODUCTION: env.boolean(false),
    SCREENSHOT_CHROMIUM_EXECUTABLE: z.string().min(1).optional(),
  })
  .superRefine((c, ctx) => {
    refuseExampleSecret(ctx, c.NODE_ENV, "SCREENSHOT_TOKEN", c.SCREENSHOT_TOKEN);
    if (
      c.NODE_ENV === "production" &&
      c.SCREENSHOT_CHROMIUM_NO_SANDBOX &&
      !c.SCREENSHOT_ALLOW_UNSANDBOXED_IN_PRODUCTION
    )
      ctx.addIssue({
        code: "custom",
        path: ["SCREENSHOT_CHROMIUM_NO_SANDBOX"],
        message:
          "is refused in production; set SCREENSHOT_ALLOW_UNSANDBOXED_IN_PRODUCTION=true to override",
      });
  });

export type ScreenshotConfig = ReturnType<typeof loadScreenshotConfig>;

export function loadScreenshotConfig(source?: Record<string, string | undefined>) {
  const c = loadConfig(schema, source);
  return {
    nodeEnv: c.NODE_ENV,
    logLevel: c.LOG_LEVEL,
    host: c.SCREENSHOT_HOST,
    port: c.SCREENSHOT_PORT,
    token: c.SCREENSHOT_TOKEN,
    allowedPrefixes: c.SCREENSHOT_ALLOWED_PREFIXES,
    sharedPaths: c.SCREENSHOT_SHARED_PATHS,
    concurrency: c.SCREENSHOT_CONCURRENCY,
    queueSize: c.SCREENSHOT_QUEUE_SIZE,
    timeoutMs: c.SCREENSHOT_TIMEOUT_MS,
    maxHeight: c.SCREENSHOT_MAX_HEIGHT,
    maxBytes: c.SCREENSHOT_MAX_BYTES,
    recycleAfter: c.SCREENSHOT_RECYCLE_AFTER,
    chromium: {
      noSandbox: c.SCREENSHOT_CHROMIUM_NO_SANDBOX,
      executablePath: c.SCREENSHOT_CHROMIUM_EXECUTABLE,
    },
  };
}
