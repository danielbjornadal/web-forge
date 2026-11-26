import { parseArgs } from "node:util";
import { loadConfigOrExit } from "@forge/config";
import { createDb, loadDbConfig } from "@forge/db";
import {
  createApiKey,
  createWorkspace,
  findWorkspaceBySlug,
  listApiKeys,
  revokeApiKey,
} from "../auth/api-keys";
import { type Actor, type Scope, scopes } from "../auth/principal";
import { AppError } from "../errors";

const usage = `Usage: npm run forge -w @forge/api -- <command>

Commands:
  create-workspace <slug> <name>
  create-key --workspace <slug> --name <name> --scopes <scope,scope> [--site <siteId>]
  list-keys --workspace <slug>
  revoke-key <id>

Scopes: ${scopes.join(", ")}`;

const actor: Actor = { kind: "system", name: "cli" };

class UsageError extends Error {}

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      workspace: { type: "string" },
      name: { type: "string" },
      scopes: { type: "string" },
      site: { type: "string" },
    },
  });
  if (!command || command === "help" || command === "--help") {
    console.log(usage);
    return;
  }

  const { databaseUrl } = loadConfigOrExit(() => loadDbConfig());
  const { db, close } = createDb(databaseUrl, { max: 1 });
  try {
    const workspace = async () => {
      if (!values.workspace) throw new UsageError("--workspace is required");
      const row = await findWorkspaceBySlug(db, values.workspace);
      if (!row) throw new UsageError(`No workspace ${values.workspace}`);
      return row;
    };
    switch (command) {
      case "create-workspace": {
        const [slug, ...name] = positionals;
        if (!slug || name.length === 0) throw new UsageError("create-workspace <slug> <name>");
        const row = await createWorkspace(db, actor, { slug, name: name.join(" ") });
        console.log(JSON.stringify({ id: row.id, slug: row.slug, name: row.name }, null, 2));
        return;
      }
      case "create-key": {
        const ws = await workspace();
        if (!values.name) throw new UsageError("--name is required");
        if (!values.scopes) throw new UsageError("--scopes is required");
        const { apiKey, secret } = await createApiKey(db, actor, {
          workspaceId: ws.id,
          name: values.name,
          scopes: values.scopes.split(",").map((s) => s.trim()) as Scope[],
          siteId: values.site ?? null,
        });
        console.error(
          "The key is shown once and cannot be read again. Store it now, in a secret manager.",
        );
        console.log(secret);
        console.error(JSON.stringify(apiKey, null, 2));
        return;
      }
      case "list-keys": {
        const ws = await workspace();
        console.log(JSON.stringify(await listApiKeys(db, ws.id), null, 2));
        return;
      }
      case "revoke-key": {
        const [id] = positionals;
        if (!id) throw new UsageError("revoke-key <id>");
        console.log(JSON.stringify(await revokeApiKey(db, actor, id), null, 2));
        return;
      }
      default:
        throw new UsageError(`Unknown command ${command}`);
    }
  } finally {
    await close();
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  if (error instanceof UsageError) console.error(`${error.message}\n\n${usage}`);
  else if (error instanceof AppError) console.error(`${error.message}`);
  else console.error(error);
  process.exitCode = 1;
});
