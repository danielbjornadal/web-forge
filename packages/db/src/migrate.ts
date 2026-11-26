import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb } from "./client";

/** The SQL migrations drizzle-kit generates (`npm run db:generate`). */
export const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

const MIGRATION_LOCK = 7_262_001;

/**
 * Applies pending migrations. An advisory lock lets several processes start at
 * once: the first migrates, the others wait and then find nothing to do.
 */
export async function runMigrations(url: string): Promise<void> {
  const { db, close } = createDb(url, { max: 1 });
  try {
    await db.execute(sql`select pg_advisory_lock(${MIGRATION_LOCK})`);
    await migrate(db, { migrationsFolder });
  } finally {
    await close();
  }
}
