import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { type ApiKey, and, apiKeys, desc, eq, isNull, lt, or, sites, workspaces } from "@forge/db";
import { AppError } from "../errors";
import { recordAudit } from "../services/audit";
import { type DbOrTx, isUuid } from "../services/db";
import { type Actor, scopes as knownScopes, type Principal, type Scope } from "./principal";

const alphabet = "abcdefghijklmnopqrstuvwxyz234567";

/** Lowercase base32 without padding. */
function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

const keyPattern = /^fk_([a-z2-7]{8})_([a-z2-7]{52})$/;

/** The last-used time is written at most this often per key. */
const LAST_USED_INTERVAL_MS = 60_000;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** A new key `fk_<prefix>_<secret>`: 40 random bits of prefix and 256 of secret, both base32. */
export function generateApiKey(): { key: string; prefix: string; hash: string } {
  const prefix = base32(randomBytes(5));
  const secret = base32(randomBytes(32));
  return { key: `fk_${prefix}_${secret}`, prefix, hash: sha256Hex(secret) };
}

export function parseApiKey(key: string): { prefix: string; secret: string } | null {
  const match = keyPattern.exec(key);
  if (!match?.[1] || !match[2]) return null;
  return { prefix: match[1], secret: match[2] };
}

function principalOf(row: ApiKey): Principal {
  const scopes = row.scopes.filter((s): s is Scope =>
    (knownScopes as readonly string[]).includes(s),
  );
  return {
    kind: "api_key",
    keyId: row.id,
    workspaceId: row.workspaceId,
    scopes,
    siteId: row.siteId,
  };
}

/** The principal of a presented key, or null when the key is malformed, unknown or revoked. */
export async function authenticateApiKey(
  db: DbOrTx,
  presented: string,
  now: Date,
): Promise<Principal | null> {
  const parsed = parseApiKey(presented);
  if (!parsed) return null;
  const [row] = await db.select().from(apiKeys).where(eq(apiKeys.prefix, parsed.prefix)).limit(1);
  const expected = Buffer.from(row?.hash ?? "0".repeat(64), "hex");
  const actual = Buffer.from(sha256Hex(parsed.secret), "hex");
  const matches = expected.length === actual.length && timingSafeEqual(expected, actual);
  if (!row || !matches || row.revokedAt !== null) return null;

  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= LAST_USED_INTERVAL_MS) {
    const staleBefore = new Date(now.getTime() - LAST_USED_INTERVAL_MS);
    await db
      .update(apiKeys)
      .set({ lastUsedAt: now })
      .where(
        and(
          eq(apiKeys.id, row.id),
          or(isNull(apiKeys.lastUsedAt), lt(apiKeys.lastUsedAt, staleBefore)),
        ),
      );
  }
  return principalOf(row);
}

export type ApiKeyView = {
  id: string;
  workspaceId: string;
  siteId: string | null;
  name: string;
  prefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
};

export function apiKeyView(row: ApiKey): ApiKeyView {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    siteId: row.siteId,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export type CreateApiKeyInput = {
  workspaceId: string;
  name: string;
  scopes: Scope[];
  siteId?: string | null;
};

/** Creates a key; the secret is returned once and only its hash is stored. */
export async function createApiKey(
  db: DbOrTx,
  actor: Actor,
  input: CreateApiKeyInput,
): Promise<{ apiKey: ApiKeyView; secret: string }> {
  if (input.scopes.length === 0) throw new AppError("validation_failed", "A key needs a scope");
  const unknown = input.scopes.filter((s) => !(knownScopes as readonly string[]).includes(s));
  if (unknown.length > 0)
    throw new AppError("validation_failed", `Unknown scopes: ${unknown.join(", ")}`, {
      known: knownScopes,
    });
  const siteId = input.siteId ?? null;
  if (siteId !== null) {
    const [site] = isUuid(siteId)
      ? await db
          .select({ id: sites.id })
          .from(sites)
          .where(and(eq(sites.id, siteId), eq(sites.workspaceId, input.workspaceId)))
      : [];
    if (!site) throw new AppError("not_found", "No such site in the workspace");
  }
  const { key, prefix, hash } = generateApiKey();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(apiKeys)
      .values({
        workspaceId: input.workspaceId,
        siteId,
        name: input.name,
        prefix,
        hash,
        scopes: [...new Set(input.scopes)],
      })
      .returning();
    if (!row) throw new Error("Insert returned no row");
    await recordAudit(tx, {
      actor,
      workspaceId: row.workspaceId,
      siteId,
      action: "api_key.create",
      details: { keyId: row.id, scopes: row.scopes },
    });
    return { apiKey: apiKeyView(row), secret: key };
  });
}

export async function listApiKeys(db: DbOrTx, workspaceId: string): Promise<ApiKeyView[]> {
  const rows = await db
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.workspaceId, workspaceId))
    .orderBy(desc(apiKeys.createdAt));
  return rows.map(apiKeyView);
}

/** Revokes a key; revoking a revoked key keeps its first revocation time. */
export async function revokeApiKey(db: DbOrTx, actor: Actor, id: string): Promise<ApiKeyView> {
  if (!isUuid(id)) throw new AppError("not_found", "API key not found");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
      .returning();
    if (!row) {
      const [existing] = await tx.select().from(apiKeys).where(eq(apiKeys.id, id));
      if (!existing) throw new AppError("not_found", "API key not found");
      return apiKeyView(existing);
    }
    await recordAudit(tx, {
      actor,
      workspaceId: row.workspaceId,
      siteId: row.siteId,
      action: "api_key.revoke",
      details: { keyId: row.id },
    });
    return apiKeyView(row);
  });
}

export async function findWorkspaceBySlug(db: DbOrTx, slug: string) {
  const [row] = await db.select().from(workspaces).where(eq(workspaces.slug, slug)).limit(1);
  return row ?? null;
}

export async function createWorkspace(
  db: DbOrTx,
  actor: Actor,
  input: { slug: string; name: string },
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(workspaces)
      .values(input)
      .onConflictDoNothing({ target: workspaces.slug })
      .returning();
    if (!row) throw new AppError("conflict", `The workspace ${input.slug} exists`);
    await recordAudit(tx, {
      actor,
      workspaceId: row.id,
      action: "workspace.create",
      details: { slug: row.slug },
    });
    return row;
  });
}
