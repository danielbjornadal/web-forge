import { env, loadConfig } from "@forge/config";
import { z } from "zod";

const schema = z.object({ DATABASE_URL: env.postgresUrl() });

/** Configuration of the database scripts (migrate, seed). */
export function loadDbConfig(source?: Record<string, string | undefined>) {
  const config = loadConfig(schema, source);
  return { databaseUrl: config.DATABASE_URL };
}
