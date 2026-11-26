import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema> & { $client: postgres.Sql };

export type DbHandle = {
  db: Database;
  client: postgres.Sql;
  /** Waits up to five seconds for running queries, then closes every connection. */
  close: () => Promise<void>;
};

export function createDb(url: string, options: { max?: number } = {}): DbHandle {
  const client = postgres(url, { max: options.max ?? 10, onnotice: () => {} });
  const db = drizzle(client, { schema });
  return { db, client, close: () => client.end({ timeout: 5 }) };
}

/** Resolves when the database answers a query. Aborting the signal cancels the query. */
export async function pingDatabase(client: postgres.Sql, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  const query = client`select 1`.execute();
  const cancel = () => void query.cancel();
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    await query;
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}
