import { loadConfigOrExit } from "@forge/config";
import { loadDbConfig } from "../src/config";
import { runMigrations } from "../src/migrate";

const { databaseUrl } = loadConfigOrExit(() => loadDbConfig());
await runMigrations(databaseUrl);
console.log("Migrations applied");
