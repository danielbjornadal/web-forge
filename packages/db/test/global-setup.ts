import { runMigrations } from "../src/migrate";
import { testDatabaseUrl } from "../src/testing";

/**
 * Vitest global setup for tests that need Postgres: migrates the test database
 * once per run. Needs `docker compose up -d`; without the database the run fails.
 */
export default async function setup() {
  const url = testDatabaseUrl();
  try {
    await runMigrations(url);
  } catch (error) {
    throw new Error(
      `Cannot migrate the test database at ${new URL(url).host}. Is it running? Start it with \`docker compose up -d\`.`,
      { cause: error },
    );
  }
}
