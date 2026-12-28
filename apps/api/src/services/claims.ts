import { and, type ClaimLink, claimLinks, desc, eq, gt, isNull, sites } from "@forge/db";
import { z } from "zod";
import { authorizeSite, requirePerson } from "../auth/authorize";
import { type Actor, actorLabel, type Principal } from "../auth/principal";
import { AppError } from "../errors";
import { recordAudit } from "./audit";
import { type DbOrTx, isUuid } from "./db";
import type { ServiceDeps } from "./deps";
import { requirePlan } from "./entitlements";
import { hashLinkToken, newLinkToken } from "./ids";
import { grantMembership } from "./members";

/**
 * Claim links hand a site over to its owner: a single-use link to the Studio, where the
 * owner signs in and becomes the site's owner. Only the SHA-256 of the token is stored.
 * A site has at most one usable link: creating or redeeming one revokes the other unused ones.
 */

export type ClaimLinkStatus = "active" | "used" | "revoked" | "expired";

export type ClaimLinkView = {
  id: string;
  /** Only the account with this address may redeem the link, when set. */
  email: string | null;
  status: ClaimLinkStatus;
  expiresAt: string;
  usedAt: string | null;
  createdBy: string;
  createdAt: string;
};

function claimLinkStatus(row: ClaimLink, now: Date): ClaimLinkStatus {
  if (row.usedAt !== null) return "used";
  if (row.revokedAt !== null) return "revoked";
  return row.expiresAt.getTime() > now.getTime() ? "active" : "expired";
}

function claimLinkView(row: ClaimLink, now: Date): ClaimLinkView {
  return {
    id: row.id,
    email: row.email,
    status: claimLinkStatus(row, now),
    expiresAt: row.expiresAt.toISOString(),
    usedAt: row.usedAt?.toISOString() ?? null,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Revokes the site's unused, unexpired, unrevoked links; returns how many. */
async function revokeUnused(tx: DbOrTx, siteId: string, now: Date): Promise<number> {
  const revoked = await tx
    .update(claimLinks)
    .set({ revokedAt: now })
    .where(
      and(
        eq(claimLinks.siteId, siteId),
        isNull(claimLinks.usedAt),
        isNull(claimLinks.revokedAt),
        gt(claimLinks.expiresAt, now),
      ),
    )
    .returning({ id: claimLinks.id });
  return revoked.length;
}

export const createClaimLinkInputSchema = z.strictObject({
  email: z.email().max(254).optional(),
  ttlDays: z.number().int().min(1).max(30).default(14),
});

export type CreateClaimLinkInput = z.input<typeof createClaimLinkInputSchema>;

/** The site, for a system actor such as the CLI, which may act on any site that is not archived. */
async function siteForSystem(db: DbOrTx, siteId: string) {
  const [site] = isUuid(siteId)
    ? await db.select().from(sites).where(eq(sites.id, siteId)).limit(1)
    : [];
  if (!site) throw new AppError("not_found", "Site not found");
  if (site.status === "archived")
    throw new AppError("forbidden", "The site is archived", { reason: "site_archived" });
  return site;
}

/**
 * A single-use link for the business owner to claim the site in the Studio. The token
 * (256 random bits, base32) is in the returned URL only; the site's unused older links
 * stop working. On a deployment with plans, the site needs one first.
 */
export async function createClaimLink(
  deps: Pick<ServiceDeps, "db" | "clock" | "studio" | "plans">,
  actor: Actor,
  siteId: string,
  input: CreateClaimLinkInput = {},
): Promise<{ claimLink: ClaimLinkView; url: string; expiresAt: string }> {
  const data = createClaimLinkInputSchema.parse(input);
  const site =
    actor.kind === "system"
      ? await siteForSystem(deps.db, siteId)
      : await authorizeSite(deps.db, actor, siteId, "manage_members");
  if (site.status !== "draft")
    throw new AppError("conflict", "The site is claimed; invite people to it instead", {
      reason: "site_claimed",
    });
  requirePlan(deps.plans, site);
  const now = deps.clock.now();
  const token = newLinkToken();
  const tokenHash = hashLinkToken(token);
  if (!tokenHash) throw new Error("A new link token is malformed");
  const expiresAt = new Date(now.getTime() + data.ttlDays * 86_400_000);
  return deps.db.transaction(async (tx) => {
    const revoked = await revokeUnused(tx, site.id, now);
    const [row] = await tx
      .insert(claimLinks)
      .values({
        siteId: site.id,
        tokenHash,
        email: data.email?.toLowerCase() ?? null,
        expiresAt,
        createdBy: actorLabel(actor),
      })
      .returning();
    if (!row) throw new Error("Insert returned no row");
    await recordAudit(tx, {
      actor,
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
      url: `${deps.studio.url}/claim#${token}`,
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

/**
 * The claim link of `token` with its site, refused unless it can still be redeemed.
 * `lock` takes a row lock, for redeeming inside a transaction.
 */
async function usableClaim(db: DbOrTx, token: string, now: Date, lock: boolean) {
  const tokenHash = hashLinkToken(token);
  if (!tokenHash) throw new AppError("not_found", "Claim link not found");
  const query = db
    .select({ link: claimLinks, site: sites })
    .from(claimLinks)
    .innerJoin(sites, eq(sites.id, claimLinks.siteId))
    .where(eq(claimLinks.tokenHash, tokenHash))
    .limit(1);
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw new AppError("not_found", "Claim link not found");
  const status = claimLinkStatus(row.link, now);
  if (status === "used" || status === "revoked")
    throw new AppError("claim_used", "The claim link has been used or revoked");
  if (status === "expired") throw new AppError("claim_expired", "The claim link has expired");
  if (row.site.status === "archived")
    throw new AppError("forbidden", "The site is archived", { reason: "site_archived" });
  if (row.site.status !== "draft") throw new AppError("claim_used", "The site has been claimed");
  return row;
}

/** What the signed-in person sees before redeeming a claim link. */
export async function getClaim(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
  token: string,
): Promise<{
  site: { id: string; name: string };
  expiresAt: string;
  emailRequired: boolean;
  emailMatches: boolean;
}> {
  const person = requirePerson(principal);
  const { link, site } = await usableClaim(deps.db, token, deps.clock.now(), false);
  return {
    site: { id: site.id, name: site.name },
    expiresAt: link.expiresAt.toISOString(),
    emailRequired: link.email !== null,
    emailMatches: link.email === null || link.email === person.email,
  };
}

/**
 * Makes the signed-in person an owner of the link's site and uses the link up. A draft
 * site becomes claimed, and live unless it is already; the site's other unused links stop
 * working.
 */
export async function redeemClaim(
  deps: Pick<ServiceDeps, "db" | "clock" | "plans">,
  principal: Principal,
  token: string,
): Promise<{ siteId: string }> {
  const person = requirePerson(principal);
  const now = deps.clock.now();
  return deps.db.transaction(async (tx) => {
    const { link, site } = await usableClaim(tx, token, now, true);
    if (link.email !== null && link.email !== person.email)
      throw new AppError(
        "claim_email_mismatch",
        "The claim link is for another e-mail address; sign in with that address",
      );
    requirePlan(deps.plans, site);
    await tx
      .update(claimLinks)
      .set({ usedAt: now, usedBy: person.userId })
      .where(eq(claimLinks.id, link.id));
    const previousRoles = await grantMembership(tx, site.id, person.userId, ["owner"]);
    const claimed = await tx
      .update(sites)
      .set({ status: "claimed", claimedAt: now, liveAt: site.liveAt ?? now })
      .where(and(eq(sites.id, site.id), eq(sites.status, "draft")))
      .returning({ id: sites.id });
    const revoked = await revokeUnused(tx, site.id, now);
    await recordAudit(tx, {
      actor: person,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "claim_link.redeem",
      details: {
        claimLinkId: link.id,
        previousRoles,
        siteClaimed: claimed.length > 0,
        revoked,
      },
    });
    return { siteId: site.id };
  });
}
