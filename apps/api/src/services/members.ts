import {
  and,
  asc,
  claimLinks,
  eq,
  gt,
  isNull,
  memberRoles,
  siteInvites,
  siteMembers,
  sites,
  sql,
  users,
} from "@forge/db";
import { z } from "zod";
import { authorizeSite, requirePerson, requireScope } from "../auth/authorize";
import { actorLabel, type Principal } from "../auth/principal";
import { AppError } from "../errors";
import { recordAudit } from "./audit";
import { type DbOrTx, isUuid, pgErrorCode, UNIQUE_VIOLATION } from "./db";
import type { ServiceDeps } from "./deps";
import { countMembers, requireRoom } from "./entitlements";
import { hashLinkToken, newLinkToken } from "./ids";

/**
 * Who works on a site: its members, each with one or more roles, and the invitations that
 * make more people members. An API key changes them only with the scope `members` besides
 * `workspace:admin`: a role can hold rights the key lacks, and outlives the key. A site always
 * keeps at least one owner.
 */

export type MemberRole = (typeof memberRoles)[number];

/** Roles in the order of `memberRoles`, each once. */
export function normalizeRoles(roles: readonly MemberRole[]): MemberRole[] {
  return memberRoles.filter((role) => roles.includes(role));
}

const rolesSchema = z.array(z.enum(memberRoles)).min(1).max(10).transform(normalizeRoles);

const INVITE_TTL_MS = 14 * 86_400_000;

export type MemberView = {
  userId: string;
  email: string;
  name: string;
  roles: MemberRole[];
  isYou: boolean;
};

export type InviteView = { id: string; email: string; roles: MemberRole[]; expiresAt: string };

const isOwner = sql<boolean>`'owner' = any(${siteMembers.roles})`;

/**
 * Adds `roles` to the user's roles on the site, making them a member when they are not.
 * Returns the roles they had before, if any.
 */
export async function grantMembership(
  tx: DbOrTx,
  siteId: string,
  userId: string,
  roles: MemberRole[],
): Promise<MemberRole[] | null> {
  const inserted = await tx
    .insert(siteMembers)
    .values({ siteId, userId, roles: normalizeRoles(roles) })
    .onConflictDoNothing()
    .returning({ roles: siteMembers.roles });
  if (inserted.length > 0) return null;
  const [existing] = await tx
    .select({ roles: siteMembers.roles })
    .from(siteMembers)
    .where(and(eq(siteMembers.siteId, siteId), eq(siteMembers.userId, userId)))
    .for("update");
  if (!existing) throw new Error("The membership vanished while granting it");
  const merged = normalizeRoles([...existing.roles, ...roles]);
  if (merged.length !== existing.roles.length)
    await tx
      .update(siteMembers)
      .set({ roles: merged })
      .where(and(eq(siteMembers.siteId, siteId), eq(siteMembers.userId, userId)));
  return existing.roles;
}

/** The signed-in person, the sites they are a member of, and the address template of sites. */
export async function getMe(
  deps: Pick<ServiceDeps, "db" | "sites">,
  principal: Principal,
): Promise<{
  user: { id: string; email: string; name: string; avatarUrl: string | null };
  isPlatformAdmin: boolean;
  siteUrlTemplate: string;
  sites: {
    id: string;
    name: string;
    slug: string;
    roles: MemberRole[];
    status: "draft" | "claimed" | "archived";
  }[];
}> {
  const person = requirePerson(principal);
  const [user] = await deps.db.select().from(users).where(eq(users.id, person.userId)).limit(1);
  if (!user) throw new AppError("unauthorized", "The account no longer exists");
  const memberships = await deps.db
    .select({
      id: sites.id,
      name: sites.name,
      slug: sites.slug,
      roles: siteMembers.roles,
      status: sites.status,
    })
    .from(siteMembers)
    .innerJoin(sites, eq(sites.id, siteMembers.siteId))
    .where(eq(siteMembers.userId, user.id))
    .orderBy(asc(sites.name), asc(sites.id));
  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name ?? user.email,
      avatarUrl: user.avatarUrl,
    },
    isPlatformAdmin: person.isPlatformAdmin,
    siteUrlTemplate: deps.sites.urlTemplate,
    sites: memberships,
  };
}

/** The site's members, owners first, and its open invitations. */
export async function listMembers(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
  siteId: string,
): Promise<{ members: MemberView[]; invites: InviteView[] }> {
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  const youId = principal.kind === "user" ? principal.userId : null;
  const members = await deps.db
    .select({
      userId: users.id,
      email: users.email,
      name: users.name,
      roles: siteMembers.roles,
    })
    .from(siteMembers)
    .innerJoin(users, eq(users.id, siteMembers.userId))
    .where(eq(siteMembers.siteId, site.id))
    .orderBy(sql`${isOwner} desc`, asc(users.email));
  const invites = await deps.db
    .select({
      id: siteInvites.id,
      email: siteInvites.email,
      roles: siteInvites.roles,
      expiresAt: siteInvites.expiresAt,
    })
    .from(siteInvites)
    .where(
      and(
        eq(siteInvites.siteId, site.id),
        isNull(siteInvites.acceptedAt),
        isNull(siteInvites.revokedAt),
        gt(siteInvites.expiresAt, deps.clock.now()),
      ),
    )
    .orderBy(asc(siteInvites.createdAt), asc(siteInvites.id));
  return {
    members: members.map((m) => ({
      userId: m.userId,
      email: m.email,
      name: m.name ?? m.email,
      roles: m.roles,
      isYou: m.userId === youId,
    })),
    invites: invites.map((i) => ({ ...i, expiresAt: i.expiresAt.toISOString() })),
  };
}

export const createInviteInputSchema = z.strictObject({
  email: z.email().max(254),
  roles: rolesSchema,
});

export type CreateInviteInput = z.input<typeof createInviteInputSchema>;

/**
 * A single-use invitation to the Studio for the person signed in with `email`, valid for
 * 14 days. Open invitations to the same address stop working. An open invitation takes one of
 * the members the site's plan allows.
 */
export async function createInvite(
  deps: Pick<ServiceDeps, "db" | "clock" | "studio" | "plans">,
  principal: Principal,
  siteId: string,
  input: CreateInviteInput,
): Promise<{ url: string; expiresAt: string }> {
  requireScope(principal, "members");
  const data = createInviteInputSchema.parse(input);
  const email = data.email.toLowerCase();
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  const now = deps.clock.now();
  const token = newLinkToken();
  const tokenHash = hashLinkToken(token);
  if (!tokenHash) throw new Error("A new link token is malformed");
  const create = () =>
    deps.db.transaction(async (tx) => {
      const [member] = await tx
        .select({ userId: siteMembers.userId })
        .from(siteMembers)
        .innerJoin(users, eq(users.id, siteMembers.userId))
        .where(and(eq(siteMembers.siteId, site.id), eq(sql`lower(${users.email})`, email)))
        .limit(1);
      if (member)
        throw new AppError("conflict", "The address is already a member of the site", {
          reason: "already_member",
        });
      const revoked = await tx
        .update(siteInvites)
        .set({ revokedAt: now })
        .where(
          and(
            eq(siteInvites.siteId, site.id),
            eq(siteInvites.email, email),
            isNull(siteInvites.acceptedAt),
            isNull(siteInvites.revokedAt),
          ),
        )
        .returning({ id: siteInvites.id });
      const [row] = await tx
        .insert(siteInvites)
        .values({
          siteId: site.id,
          email,
          roles: data.roles,
          tokenHash,
          expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
          createdBy: actorLabel(principal),
        })
        .returning();
      if (!row) throw new Error("Insert returned no row");
      await requireRoom(deps.plans, site, "members", async () => {
        // One invitation at a time, so two cannot take the last place.
        await tx
          .select({ id: sites.id })
          .from(sites)
          .where(eq(sites.id, site.id))
          .for("no key update");
        return countMembers(tx, site.id, now);
      });
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId: site.id,
        action: "invite.create",
        details: { inviteId: row.id, roles: row.roles, revoked: revoked.length },
      });
      return { url: `${deps.studio.url}/invite#${token}`, expiresAt: row.expiresAt.toISOString() };
    });

  try {
    return await create();
  } catch (error) {
    // A concurrent invitation to the same address took the one open slot; revoke it and retry.
    if (pgErrorCode(error) !== UNIQUE_VIOLATION) throw error;
    return create();
  }
}

export async function revokeInvite(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
  siteId: string,
  inviteId: string,
): Promise<void> {
  requireScope(principal, "members");
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  if (!isUuid(inviteId)) throw new AppError("not_found", "Invitation not found");
  await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(siteInvites)
      .set({ revokedAt: deps.clock.now() })
      .where(
        and(
          eq(siteInvites.id, inviteId),
          eq(siteInvites.siteId, site.id),
          isNull(siteInvites.acceptedAt),
          isNull(siteInvites.revokedAt),
        ),
      )
      .returning({ id: siteInvites.id });
    if (!row) throw new AppError("not_found", "Invitation not found");
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "invite.revoke",
      details: { inviteId },
    });
  });
}

/**
 * The member's current role and the number of owners, with the site's owner rows and the
 * member's row locked, so two changes cannot both remove the last owner.
 */
async function lockMember(tx: DbOrTx, siteId: string, userId: string) {
  const owners = await tx
    .select({ userId: siteMembers.userId })
    .from(siteMembers)
    .where(and(eq(siteMembers.siteId, siteId), isOwner))
    .for("update");
  const [member] = await tx
    .select({ userId: users.id, email: users.email, name: users.name, roles: siteMembers.roles })
    .from(siteMembers)
    .innerJoin(users, eq(users.id, siteMembers.userId))
    .where(and(eq(siteMembers.siteId, siteId), eq(siteMembers.userId, userId)))
    .for("update", { of: siteMembers });
  if (!member) throw new AppError("not_found", "Member not found");
  return { member, owners: owners.length };
}

const lastOwner = () =>
  new AppError("last_owner", "A site needs at least one owner; make someone else owner first");

export const updateMemberInputSchema = z.strictObject({ roles: rolesSchema });

export type UpdateMemberInput = z.input<typeof updateMemberInputSchema>;

/**
 * Replaces the member's roles. A member who is no longer an owner stops the unused claim
 * links and open invitations they created on the site, as they could no longer create them.
 */
export async function updateMemberRoles(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
  siteId: string,
  userId: string,
  input: UpdateMemberInput,
): Promise<MemberView> {
  requireScope(principal, "members");
  const { roles } = updateMemberInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  if (!isUuid(userId)) throw new AppError("not_found", "Member not found");
  return deps.db.transaction(async (tx) => {
    const { member, owners } = await lockMember(tx, site.id, userId);
    if (member.roles.includes("owner") && !roles.includes("owner") && owners <= 1)
      throw lastOwner();
    if (member.roles.join() !== roles.join()) {
      await tx
        .update(siteMembers)
        .set({ roles })
        .where(and(eq(siteMembers.siteId, site.id), eq(siteMembers.userId, userId)));
      const revoked =
        member.roles.includes("owner") && !roles.includes("owner")
          ? await revokeLinksCreatedBy(
              tx,
              actorLabel({ kind: "user", userId, email: member.email, isPlatformAdmin: false }),
              deps.clock.now(),
              site.id,
            )
          : undefined;
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId: site.id,
        action: "member.update_roles",
        details: { userId, from: member.roles, to: roles, ...(revoked && { revoked }) },
      });
    }
    return {
      userId: member.userId,
      email: member.email,
      name: member.name ?? member.email,
      roles,
      isYou: principal.kind === "user" && principal.userId === member.userId,
    };
  });
}

/**
 * Revokes the unused, unexpired claim links and open invitations that `creator` (an
 * `actorLabel`) created, of one site or, without `siteId`, of every site. A link outlives
 * neither the member who handed it out nor the API key that made it.
 */
export async function revokeLinksCreatedBy(
  tx: DbOrTx,
  creator: string,
  now: Date,
  siteId?: string,
): Promise<{ claimLinks: number; invites: number }> {
  const revokedLinks = await tx
    .update(claimLinks)
    .set({ revokedAt: now })
    .where(
      and(
        eq(claimLinks.createdBy, creator),
        siteId === undefined ? undefined : eq(claimLinks.siteId, siteId),
        isNull(claimLinks.usedAt),
        isNull(claimLinks.revokedAt),
        gt(claimLinks.expiresAt, now),
      ),
    )
    .returning({ id: claimLinks.id });
  const revokedInvites = await tx
    .update(siteInvites)
    .set({ revokedAt: now })
    .where(
      and(
        eq(siteInvites.createdBy, creator),
        siteId === undefined ? undefined : eq(siteInvites.siteId, siteId),
        isNull(siteInvites.acceptedAt),
        isNull(siteInvites.revokedAt),
        gt(siteInvites.expiresAt, now),
      ),
    )
    .returning({ id: siteInvites.id });
  return { claimLinks: revokedLinks.length, invites: revokedInvites.length };
}

export async function removeMember(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
  siteId: string,
  userId: string,
): Promise<void> {
  requireScope(principal, "members");
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  if (!isUuid(userId)) throw new AppError("not_found", "Member not found");
  await deps.db.transaction(async (tx) => {
    const { member, owners } = await lockMember(tx, site.id, userId);
    if (member.roles.includes("owner") && owners <= 1) throw lastOwner();
    await tx
      .delete(siteMembers)
      .where(and(eq(siteMembers.siteId, site.id), eq(siteMembers.userId, userId)));
    const revoked = await revokeLinksCreatedBy(
      tx,
      actorLabel({ kind: "user", userId, email: member.email, isPlatformAdmin: false }),
      deps.clock.now(),
      site.id,
    );
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "member.remove",
      details: { userId, roles: member.roles, revoked },
    });
  });
}

/** The invitation of `token` with its site, refused unless it can still be accepted. */
async function usableInvite(db: DbOrTx, token: string, now: Date, lock: boolean) {
  const tokenHash = hashLinkToken(token);
  if (!tokenHash) throw new AppError("not_found", "Invitation not found");
  const query = db
    .select({ invite: siteInvites, site: sites })
    .from(siteInvites)
    .innerJoin(sites, eq(sites.id, siteInvites.siteId))
    .where(eq(siteInvites.tokenHash, tokenHash))
    .limit(1);
  const [row] = lock ? await query.for("update", { of: siteInvites }) : await query;
  if (!row) throw new AppError("not_found", "Invitation not found");
  if (row.invite.acceptedAt !== null || row.invite.revokedAt !== null)
    throw new AppError("invite_used", "The invitation has been used or revoked");
  if (row.invite.expiresAt.getTime() <= now.getTime())
    throw new AppError("invite_expired", "The invitation has expired");
  if (row.site.status === "archived")
    throw new AppError("forbidden", "The site is archived", { reason: "site_archived" });
  return row;
}

/** What the signed-in person sees before accepting an invitation. */
export async function getInvite(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
  token: string,
): Promise<{
  site: { id: string; name: string };
  roles: MemberRole[];
  expiresAt: string;
  emailMatches: boolean;
}> {
  const person = requirePerson(principal);
  const { invite, site } = await usableInvite(deps.db, token, deps.clock.now(), false);
  return {
    site: { id: site.id, name: site.name },
    roles: invite.roles,
    expiresAt: invite.expiresAt.toISOString(),
    emailMatches: invite.email === person.email,
  };
}

/** Makes the signed-in person, who must have the invited address, a member of the site. */
export async function acceptInvite(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
  token: string,
): Promise<{ siteId: string }> {
  const person = requirePerson(principal);
  const now = deps.clock.now();
  return deps.db.transaction(async (tx) => {
    const { invite, site } = await usableInvite(tx, token, now, true);
    if (invite.email !== person.email)
      throw new AppError(
        "invite_email_mismatch",
        "The invitation is for another e-mail address; sign in with that address",
      );
    await tx
      .update(siteInvites)
      .set({ acceptedAt: now, acceptedBy: person.userId })
      .where(eq(siteInvites.id, invite.id));
    const previousRoles = await grantMembership(tx, site.id, person.userId, invite.roles);
    await recordAudit(tx, {
      actor: person,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "invite.accept",
      details: { inviteId: invite.id, roles: invite.roles, previousRoles },
    });
    return { siteId: site.id };
  });
}
