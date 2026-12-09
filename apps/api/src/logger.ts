import { type DestinationStream, type Logger, pino } from "pino";

export type { Logger };

/**
 * The parameter lines of the failed queries in an error's cause chain. drizzle puts a
 * failed query's values, which are people's names, addresses and messages, into its
 * message and `params`.
 */
function queryParameterLines(error: unknown): string[] {
  const lines: string[] = [];
  let current = error;
  for (let depth = 0; depth < 10 && current && typeof current === "object"; depth++) {
    const { query, params, cause } = current as {
      query?: unknown;
      params?: unknown;
      cause?: unknown;
    };
    if (typeof query === "string" && Array.isArray(params)) lines.push(`\nparams: ${params}`);
    current = cause;
  }
  return lines;
}

/** pino's error serializer, without the values of failed queries. */
export function serializeError(error: Error): object {
  const serialized = pino.stdSerializers.err(error) as Record<string, unknown>;
  const lines = queryParameterLines(error);
  if (lines.length === 0) return serialized;
  for (const field of ["message", "stack"]) {
    const text = serialized[field];
    if (typeof text === "string")
      serialized[field] = lines.reduce((rest, line) => rest.replaceAll(line, ""), text);
  }
  delete serialized.params;
  return serialized;
}

/** JSON logs on stdout. */
export function createLogger(level: string, destination?: DestinationStream): Logger {
  return pino(
    {
      level,
      base: { service: "api" },
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: { paths: ["req.headers.authorization", "req.headers.cookie"], remove: true },
      serializers: { err: serializeError },
    },
    destination,
  );
}
