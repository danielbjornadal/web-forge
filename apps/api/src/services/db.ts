import type { Database } from "@forge/db";

/** A transaction opened with `db.transaction()`. */
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The database or a transaction on it: functions taking this run inside the caller's transaction. */
export type DbOrTx = Database | Tx;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids of rows are UUIDs; anything else cannot name a row and is answered like a missing one. */
export function isUuid(value: string): boolean {
  return uuidPattern.test(value);
}

/** The Postgres error code of a failed query (`23505`: unique violation), when it has one. */
export function pgErrorCode(error: unknown): string | undefined {
  for (let e: unknown = error; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

export const UNIQUE_VIOLATION = "23505";
