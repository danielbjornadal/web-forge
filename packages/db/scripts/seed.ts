import { loadConfigOrExit } from "@forge/config";
import { createDb } from "../src/client";
import { loadDbConfig } from "../src/config";
import { seedDemo } from "../src/seed/demo";

const { databaseUrl } = loadConfigOrExit(() => loadDbConfig());
const { db, close } = createDb(databaseUrl, { max: 1 });
try {
  const { siteId } = await seedDemo(db);
  console.log(`Demo site: ${siteId} (slug demo)`);
} finally {
  await close();
}
