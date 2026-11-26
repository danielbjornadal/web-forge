import { sql } from "drizzle-orm";
import type { Database } from "./client";

const fallbackTestUrl = "postgres://forge:forge@localhost:55432/forge_test";

/**
 * The database of tests that need Postgres: TEST_DATABASE_URL, or the
 * `forge_test` database of docker-compose.yml. Its name must end in `_test`,
 * since tests empty it.
 */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL || fallbackTestUrl;
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith("_test"))
    throw new Error(`TEST_DATABASE_URL must name a database ending in _test, not "${name}"`);
  return url;
}

/** Empties every table of the public schema; migrations stay applied. */
export async function truncateAll(db: Database): Promise<void> {
  const rows = await db.execute<{ tablename: string }>(
    sql`select tablename from pg_tables where schemaname = 'public'`,
  );
  if (rows.length === 0) return;
  const tables = rows.map((row) => `"public"."${row.tablename}"`).join(", ");
  await db.execute(sql.raw(`truncate ${tables} restart identity cascade`));
}
