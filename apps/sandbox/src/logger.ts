import { type Logger, pino } from "pino";

export type { Logger };

/** JSON logs on stdout. Request bodies, which hold agent code, are never logged. */
export function createLogger(level: string): Logger {
  return pino({
    level,
    base: { service: "sandbox" },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: ["req.headers.authorization"], remove: true },
  });
}
