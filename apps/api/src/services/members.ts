import {
  and,
  asc,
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
import { authorizeSite, requirePerson } from "../auth/authorize";
import { actorLabel, type Principal } from "../auth/principal";
import { AppError } from "../errors";
import { recordAudit } from "./audit";
import { type DbOrTx, isUuid, pgErrorCode, UNIQUE_VIOLATION } from "./db";
import type { ServiceDeps } from "./deps";
import { hashLinkToken, newLinkToken } from "./ids";

/**
 * Who may edit a site: its members, as owners or editors, and the invitations that make
 * more people members. A site always keeps at least one owner.
 */

export type MemberRole = (typeof memberRoles)[number];

const INVITE_TTL_MS = 14 * 86_400_000;

export type MemberView = {
  userId: string;
  email: string;
  name: string;
  role: MemberRole;
  isYou: boolean;
};

export type InviteView = { id: string; email: string; role: MemberRole; expiresAt: string };

/**
 * Gives the user `role` on the site, or keeps a higher role they have: an owner stays an
 * owner. Returns the role they had before, if any.
 */
export async function grantMembership(
  tx: DbOrTx,
  siteId: string,
  userId: string,
  role: MemberRole,
): Promise<MemberRole | null> {
  const inserted = await tx
    .insert(siteMembers)
    .values({ siteId, userId, role })
    .onConflictDoNothing()
    .returning({ role: siteMembers.role });
  if (inserted.length > 0) return null;
  const [existing] = await tx
    .select({ role: siteMembers.role })
    .from(siteMembers)
    .where(and(eq(siteMembers.siteId, siteId), eq(siteMembers.userId, userId)))
    .for("update");
  if (!existing) throw new Error("The membership vanished while granting it");
  if (existing.role !== "owner" && existing.role !== role)
    await tx
      .update(siteMembers)
      .set({ role })
      .where(and(eq(siteMembers.siteId, siteId), eq(siteMembers.userId, userId)));
  return existing.role;
}

/** The signed-in person and the sites they are a member of. */
export async function getMe(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
): Promise<{
  user: { id: string; email: string; name: string; avatarUrl: string | null };
  isPlatformAdmin: boolean;
  sites: {
    id: string;
    name: string;
    slug: string;
    role: MemberRole;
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
      role: siteMembers.role,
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
      role: siteMembers.role,
    })
    .from(siteMembers)
    .innerJoin(users, eq(users.id, siteMembers.userId))
    .where(eq(siteMembers.siteId, site.id))
    .orderBy(sql`${siteMembers.role} = 'owner' desc`, asc(users.email));
  const invites = await deps.db
    .select({
      id: siteInvites.id,
      email: siteInvites.email,
      role: siteInvites.role,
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
      role: m.role,
      isYou: m.userId === youId,
    })),
    invites: invites.map((i) => ({ ...i, expiresAt: i.expiresAt.toISOString() })),
  };
}

export const createInviteInputSchema = z.strictObject({
  email: z.email().max(254),
  role: z.enum(memberRoles),
});

export type CreateInviteInput = z.input<typeof createInviteInputSchema>;

/**
 * A single-use invitation to the Studio for the person signed in with `email`, valid for
 * 14 days. Open invitations to the same address stop working.
 */
export async function createInvite(
  deps: Pick<ServiceDeps, "db" | "clock" | "studio">,
  principal: Principal,
  siteId: string,
  input: CreateInviteInput,
): Promise<{ url: string; expiresAt: string }> {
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
          role: data.role,
          tokenHash,
          expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
          createdBy: actorLabel(principal),
        })
        .returning();
      if (!row) throw new Error("Insert returned no row");
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId: site.id,
        action: "invite.create",
        details: { inviteId: row.id, role: row.role, revoked: revoked.length },
      });
      return { url: `${deps.studio.url}/invite/${token}`, expiresAt: row.expiresAt.toISOString() };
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
    .where(and(eq(siteMembers.siteId, siteId), eq(siteMembers.role, "owner")))
    .for("update");
  const [member] = await tx
    .select({ userId: users.id, email: users.email, name: users.name, role: siteMembers.role })
    .from(siteMembers)
    .innerJoin(users, eq(users.id, siteMembers.userId))
    .where(and(eq(siteMembers.siteId, siteId), eq(siteMembers.userId, userId)))
    .for("update", { of: siteMembers });
  if (!member) throw new AppError("not_found", "Member not found");
  return { member, owners: owners.length };
}

const lastOwner = () =>
  new AppError("last_owner", "A site needs at least one owner; make someone else owner first");

export const updateMemberInputSchema = z.strictObject({ role: z.enum(memberRoles) });

export type UpdateMemberInput = z.input<typeof updateMemberInputSchema>;

export async function updateMemberRole(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  userId: string,
  input: UpdateMemberInput,
): Promise<MemberView> {
  const { role } = updateMemberInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  if (!isUuid(userId)) throw new AppError("not_found", "Member not found");
  return deps.db.transaction(async (tx) => {
    const { member, owners } = await lockMember(tx, site.id, userId);
    if (member.role === "owner" && role !== "owner" && owners <= 1) throw lastOwner();
    if (member.role !== role) {
      await tx
        .update(siteMembers)
        .set({ role })
        .where(and(eq(siteMembers.siteId, site.id), eq(siteMembers.userId, userId)));
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId: site.id,
        action: "member.update_role",
        details: { userId, from: member.role, to: role },
      });
    }
    return {
      userId: member.userId,
      email: member.email,
      name: member.name ?? member.email,
      role,
      isYou: principal.kind === "user" && principal.userId === member.userId,
    };
  });
}

export async function removeMember(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  userId: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  if (!isUuid(userId)) throw new AppError("not_found", "Member not found");
  await deps.db.transaction(async (tx) => {
    const { member, owners } = await lockMember(tx, site.id, userId);
    if (member.role === "owner" && owners <= 1) throw lastOwner();
    await tx
      .delete(siteMembers)
      .where(and(eq(siteMembers.siteId, site.id), eq(siteMembers.userId, userId)));
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "member.remove",
      details: { userId, role: member.role },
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
  role: MemberRole;
  expiresAt: string;
  emailMatches: boolean;
}> {
  const person = requirePerson(principal);
  const { invite, site } = await usableInvite(deps.db, token, deps.clock.now(), false);
  return {
    site: { id: site.id, name: site.name },
    role: invite.role,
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
    const previousRole = await grantMembership(tx, site.id, person.userId, invite.role);
    await recordAudit(tx, {
      actor: person,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "invite.accept",
      details: { inviteId: invite.id, role: invite.role, previousRole },
    });
    return { siteId: site.id };
  });
}
