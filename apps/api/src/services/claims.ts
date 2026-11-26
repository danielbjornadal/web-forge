import { createHash, randomBytes } from "node:crypto";
import { and, type ClaimLink, claimLinks, desc, eq, gt, isNull } from "@forge/db";
import { z } from "zod";
import { authorizeSite } from "../auth/authorize";
import { actorLabel, type Principal } from "../auth/principal";
import { recordAudit } from "./audit";
import type { DbOrTx } from "./db";
import type { ServiceDeps } from "./deps";
import { base32 } from "./ids";

/**
 * Claim links hand a site over to its owner: a single-use link to the Studio, where the
 * owner signs in and becomes the site's owner. Only the SHA-256 of the token is stored.
 * A site has at most one usable link: creating one revokes the unused ones before it,
 * by moving their expiry to the moment of revocation.
 */

export type ClaimLinkStatus = "active" | "used" | "expired";

export type ClaimLinkView = {
  id: string;
  /** Only a Google account with this verified address may redeem the link, when set. */
  email: string | null;
  status: ClaimLinkStatus;
  expiresAt: string;
  usedAt: string | null;
  createdBy: string;
  createdAt: string;
};

function claimLinkView(row: ClaimLink, now: Date): ClaimLinkView {
  const status: ClaimLinkStatus =
    row.usedAt !== null ? "used" : row.expiresAt.getTime() > now.getTime() ? "active" : "expired";
  return {
    id: row.id,
    email: row.email,
    status,
    expiresAt: row.expiresAt.toISOString(),
    usedAt: row.usedAt?.toISOString() ?? null,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

export function hashClaimToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Moves the expiry of the site's unused, unexpired links to `now`; returns how many. */
async function revokeUnused(tx: DbOrTx, siteId: string, now: Date): Promise<number> {
  const revoked = await tx
    .update(claimLinks)
    .set({ expiresAt: now })
    .where(
      and(eq(claimLinks.siteId, siteId), isNull(claimLinks.usedAt), gt(claimLinks.expiresAt, now)),
    )
    .returning({ id: claimLinks.id });
  return revoked.length;
}

export const createClaimLinkInputSchema = z.strictObject({
  email: z.email().max(254).optional(),
  ttlDays: z.number().int().min(1).max(30).default(14),
});

export type CreateClaimLinkInput = z.input<typeof createClaimLinkInputSchema>;

/**
 * A single-use link for the business owner to claim the site in the Studio. The token
 * (256 random bits, base32) is in the returned URL only; the site's unused older links
 * stop working.
 */
export async function createClaimLink(
  deps: Pick<ServiceDeps, "db" | "clock" | "studio">,
  principal: Principal,
  siteId: string,
  input: CreateClaimLinkInput = {},
): Promise<{ claimLink: ClaimLinkView; url: string; expiresAt: string }> {
  const data = createClaimLinkInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  const now = deps.clock.now();
  const token = base32(randomBytes(32));
  const expiresAt = new Date(now.getTime() + data.ttlDays * 86_400_000);
  return deps.db.transaction(async (tx) => {
    const revoked = await revokeUnused(tx, site.id, now);
    const [row] = await tx
      .insert(claimLinks)
      .values({
        siteId: site.id,
        tokenHash: hashClaimToken(token),
        email: data.email?.toLowerCase() ?? null,
        expiresAt,
        createdBy: actorLabel(principal),
      })
      .returning();
    if (!row) throw new Error("Insert returned no row");
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "claim_link.create",
      details: {
        claimLinkId: row.id,
        ttlDays: data.ttlDays,
        restrictedToEmail: row.email !== null,
        revoked,
      },
    });
    return {
      claimLink: claimLinkView(row, now),
      url: `${deps.studio.url}/claim/${token}`,
      expiresAt: row.expiresAt.toISOString(),
    };
  });
}

/** The site's claim links, newest first, without their tokens. */
export async function listClaimLinks(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
  siteId: string,
): Promise<ClaimLinkView[]> {
  await authorizeSite(deps.db, principal, siteId, "manage_members");
  const rows = await deps.db
    .select()
    .from(claimLinks)
    .where(eq(claimLinks.siteId, siteId))
    .orderBy(desc(claimLinks.createdAt), desc(claimLinks.id));
  const now = deps.clock.now();
  return rows.map((row) => claimLinkView(row, now));
}

/** Revokes every unused claim link of the site; returns how many stopped working. */
export async function revokeClaimLinks(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
  siteId: string,
): Promise<{ revoked: number }> {
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  return deps.db.transaction(async (tx) => {
    const revoked = await revokeUnused(tx, site.id, deps.clock.now());
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "claim_link.revoke",
      details: { revoked },
    });
    return { revoked };
  });
}
