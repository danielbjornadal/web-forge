import { type Logger, pino } from "pino";

export type { Logger };

/** JSON logs on stdout. */
export function createLogger(level: string): Logger {
  return pino({
    level,
    base: { service: "screenshot" },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: ["req.headers.authorization", "req.headers.cookie"], remove: true },
  });
}
