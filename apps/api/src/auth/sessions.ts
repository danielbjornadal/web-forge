import { createHash, randomBytes } from "node:crypto";
import { and, eq, lte, sessions, sql, type User, users } from "@forge/db";
import { type DbOrTx, pgErrorCode, UNIQUE_VIOLATION } from "../services/db";
import type { Principal } from "./principal";

/**
 * Studio sessions. The cookie holds 32 random bytes; the database holds their SHA-256,
 * so a leaked table opens no sessions. A session lasts 30 days from its last renewal,
 * renewed at most once a day while in use, and at most 90 days from the sign-in.
 */

/** The session cookie's name before `cookieName`. */
export const SESSION_COOKIE = "forge_session";
const DAY_MS = 86_400_000;
export const SESSION_TTL_MS = 30 * DAY_MS;
const MAX_SESSION_AGE_MS = 90 * DAY_MS;
const RENEW_AFTER_MS = DAY_MS;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

export type UserPrincipal = Extract<Principal, { kind: "user" }>;

function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createSession(
  db: DbOrTx,
  userId: string,
  now: Date,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  await db.delete(sessions).where(and(eq(sessions.userId, userId), lte(sessions.expiresAt, now)));
  await db
    .insert(sessions)
    .values({ id: hashSessionToken(token), userId, expiresAt, createdAt: now });
  return { token, expiresAt };
}

/** The person behind a session cookie, or null when the session is unknown or expired. */
export async function authenticateSession(
  db: DbOrTx,
  token: string,
  now: Date,
  platformAdminEmails: readonly string[],
): Promise<{ principal: UserPrincipal; expiresAt: Date; renewed: boolean } | null> {
  if (!tokenPattern.test(token)) return null;
  const id = hashSessionToken(token);
  const [row] = await db
    .select({
      expiresAt: sessions.expiresAt,
      createdAt: sessions.createdAt,
      userId: users.id,
      email: users.email,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, id))
    .limit(1);
  if (!row) return null;
  const endsAt = row.createdAt.getTime() + MAX_SESSION_AGE_MS;
  if (Math.min(row.expiresAt.getTime(), endsAt) <= now.getTime()) return null;

  const renewal = new Date(Math.min(now.getTime() + SESSION_TTL_MS, endsAt));
  const renewed = renewal.getTime() - row.expiresAt.getTime() > RENEW_AFTER_MS;
  const expiresAt = renewed ? renewal : row.expiresAt;
  if (renewed) await db.update(sessions).set({ expiresAt }).where(eq(sessions.id, id));
  const email = row.email.toLowerCase();
  return {
    principal: {
      kind: "user",
      userId: row.userId,
      email,
      isPlatformAdmin: platformAdminEmails.includes(email),
    },
    expiresAt,
    renewed,
  };
}

export async function deleteSession(db: DbOrTx, token: string): Promise<void> {
  if (!tokenPattern.test(token)) return;
  await db.delete(sessions).where(eq(sessions.id, hashSessionToken(token)));
}

/** The address is the account of another identity, at the same or another provider. */
export class AccountConflictError extends Error {
  constructor() {
    super("The address belongs to another account");
    this.name = "AccountConflictError";
  }
}

/**
 * Creates or refreshes the user with the identity's provider and `sub`. Refuses an address
 * that another identity already has, so one address never names two accounts.
 */
export async function upsertUser(
  db: DbOrTx,
  provider: string,
  identity: { sub: string; email: string; name: string | null; picture: string | null },
): Promise<User> {
  const email = identity.email.toLowerCase();
  try {
    return await db.transaction(async (tx) => {
      const [byEmail] = await tx
        .select({ provider: users.provider, subject: users.subject })
        .from(users)
        .where(eq(sql`lower(${users.email})`, email))
        .limit(1);
      if (byEmail && (byEmail.provider !== provider || byEmail.subject !== identity.sub))
        throw new AccountConflictError();
      const [row] = await tx
        .insert(users)
        .values({
          provider,
          subject: identity.sub,
          email,
          name: identity.name,
          avatarUrl: identity.picture,
        })
        .onConflictDoUpdate({
          target: [users.provider, users.subject],
          set: { email, name: identity.name, avatarUrl: identity.picture },
        })
        .returning();
      if (!row) throw new Error("Upsert returned no row");
      return row;
    });
  } catch (error) {
    if (pgErrorCode(error) === UNIQUE_VIOLATION) throw new AccountConflictError();
    throw error;
  }
}
