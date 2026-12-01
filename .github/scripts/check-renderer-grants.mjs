// Checks that the renderer-role ConfigMap of the GitOps repository grants the renderer's
// database role exactly the columns of `rendererGrants` in packages/db/src/renderer.ts, so a
// release whose renderer reads other columns is not deployed with grants that refuse them.
//
//   node .github/scripts/check-renderer-grants.mjs <renderer.ts> <configmap.yaml>
import { readFileSync } from "node:fs";

const [rendererPath, configMapPath] = process.argv.slice(2);
if (!rendererPath || !configMapPath) {
  console.error("Usage: check-renderer-grants.mjs <renderer.ts> <configmap.yaml>");
  process.exit(2);
}

const source = readFileSync(rendererPath, "utf8");
const block = /export const rendererGrants = \{([\s\S]*?)\} as const;/.exec(source)?.[1];
if (!block) {
  console.error(`::error::No rendererGrants in ${rendererPath}`);
  process.exit(1);
}

const expected = [...block.matchAll(/(\w+): \[([^\]]*)\]/g)].map(([, table, list]) => {
  const columns = [...list.matchAll(/"(\w+)"/g)].map(([, column]) => column);
  return `GRANT SELECT (${columns.join(", ")}) ON ${table} TO forge_renderer;`;
});
const granted = readFileSync(configMapPath, "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line.startsWith("GRANT SELECT ("));

const missing = expected.filter((grant) => !granted.includes(grant));
const extra = granted.filter((grant) => !expected.includes(grant));
for (const grant of missing) console.error(`::error::${configMapPath} lacks: ${grant}`);
for (const grant of extra)
  console.error(`::error::${configMapPath} has a grant not in rendererGrants: ${grant}`);
if (missing.length > 0 || extra.length > 0) {
  console.error(
    "Update the renderer-role ConfigMap to rendererGrants and push it, then run the images workflow again.",
  );
  process.exit(1);
}
console.log(`The renderer-role ConfigMap matches rendererGrants (${expected.length} tables).`);
