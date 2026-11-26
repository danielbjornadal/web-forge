import { createDb, runMigrations } from "@forge/db";
import { apiTestDatabaseUrl } from "./support";

/**
 * Vitest global setup of the API tests: creates the test database when it does not
 * exist (through the `postgres` maintenance database) and migrates it.
 * Needs `docker compose up -d`.
 */
export default async function setup() {
  const url = apiTestDatabaseUrl();
  const name = new URL(url).pathname.slice(1);
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`Unexpected test database name "${name}"`);
  const maintenance = new URL(url);
  maintenance.pathname = "/postgres";
  try {
    const admin = createDb(maintenance.toString(), { max: 1 });
    try {
      const rows = await admin.client`select 1 from pg_database where datname = ${name}`;
      if (rows.length === 0) await admin.client.unsafe(`create database "${name}"`);
    } finally {
      await admin.close();
    }
    await runMigrations(url);
  } catch (error) {
    throw new Error(
      `Cannot prepare the API test database at ${new URL(url).host}. Is it running? Start it with \`docker compose up -d\`.`,
      { cause: error },
    );
  }
}
