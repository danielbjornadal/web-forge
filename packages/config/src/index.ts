import { z } from "zod";

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ConfigError";
  }
}

/**
 * Parses environment variables with a zod object schema whose keys are the variable names.
 * Throws a ConfigError listing every missing or invalid variable at once.
 * Empty strings count as unset, so `FOO=` in `.env` falls back to the default.
 */
export function loadConfig<S extends z.ZodObject>(
  schema: S,
  env: Record<string, string | undefined> = process.env,
): z.infer<S> {
  const values = Object.fromEntries(
    Object.keys(schema.shape).map((key) => [key, env[key] === "" ? undefined : env[key]]),
  );
  const result = schema.safeParse(values);
  if (result.success) return result.data;
  throw new ConfigError(
    result.error.issues.map((issue) => {
      const name = issue.path.map(String).join(".");
      return values[name] === undefined ? `${name}: missing` : `${name}: ${issue.message}`;
    }),
  );
}

/** Runs `load` and, on a ConfigError, prints the list and exits with status 1. */
export function loadConfigOrExit<T>(load: () => T): T {
  try {
    return load();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}

/**
 * Reports a secret that still holds a placeholder from `.env.example` (every
 * one contains `change-me`) when NODE_ENV is production.
 */
export function refuseExampleSecret(
  ctx: z.RefinementCtx,
  nodeEnv: string,
  name: string,
  value: string | undefined,
): void {
  if (nodeEnv === "production" && value?.toLowerCase().includes("change-me"))
    ctx.addIssue({
      code: "custom",
      path: [name],
      message: "is the example value; generate one with `openssl rand -hex 32`",
    });
}

/** Reports each unset variable of `values` while another of them is set: all or none. */
export function setTogether(
  ctx: z.RefinementCtx,
  values: Record<string, string | undefined>,
): void {
  const names = Object.keys(values);
  const missing = names.filter((name) => values[name] === undefined);
  if (missing.length === 0 || missing.length === names.length) return;
  for (const name of missing)
    ctx.addIssue({
      code: "custom",
      path: [name],
      message: `must be set together with ${names.filter((n) => n !== name).join(" and ")}`,
    });
}

/** Common variable types. */
export const env = {
  url: () => z.url(),
  postgresUrl: () => z.url({ protocol: /^postgres(ql)?$/ }),
  /** An HTTP header name, lowercase. */
  headerName: (fallback: string) =>
    z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9-]+$/, "Expected a header name such as x-real-ip")
      .default(fallback),
  port: (fallback: number) => z.coerce.number().int().min(1).max(65_535).default(fallback),
  boolean: (fallback: boolean) =>
    z
      .enum(["true", "false", "1", "0"])
      .default(fallback ? "true" : "false")
      .transform((value) => value === "true" || value === "1"),
  logLevel: () =>
    z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  nodeEnv: () => z.enum(["development", "test", "production"]).default("development"),
};
