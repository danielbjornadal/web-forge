import { and, createDb, eq, isNull, siteInvites, siteMembers, sql, users } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  apiTestDatabaseUrl,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testServices,
  userPrincipal,
} from "../../test/support";
import type { Principal, Scope } from "../auth/principal";
import { AppError } from "../errors";
import type { ServiceDeps } from "./deps";
import {
  acceptInvite,
  createInvite,
  removeMember,
  revokeInvite,
  updateMemberRoles,
} from "./members";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 3 });
let deps: ServiceDeps;
let workspaceId: string;
let siteCount = 0;
let userCount = 0;

const outcomeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "ok",
    (error: unknown) => (error instanceof AppError ? error.code : error),
  );

async function seedUser(email = `user-${++userCount}@example.com`) {
  const [user] = await db
    .insert(users)
    .values({ provider: "test", subject: email, email })
    .returning();
  if (!user) throw new Error("No user");
  return userPrincipal(user.id, email);
}

/** A site with the given owners and editors, by count; returns the site and its members. */
async function seedTeam(owners: number, editors: number) {
  const { siteId } = await seedSite(db, workspaceId, `members-${++siteCount}`);
  const people = { owners: [] as string[], editors: [] as string[] };
  for (const [role, count] of [
    ["owner", owners],
    ["editor", editors],
  ] as const)
    for (let i = 0; i < count; i++) {
      const person = await seedUser();
      if (person.kind !== "user") throw new Error("Not a user");
      await db.insert(siteMembers).values({ siteId, userId: person.userId, roles: [role] });
      people[role === "owner" ? "owners" : "editors"].push(person.userId);
    }
  return { siteId, ...people };
}

beforeAll(async () => {
  await truncateAll(db);
  deps = testServices(db);
  workspaceId = await seedWorkspace(db, "members");
});
afterAll(() => close());

it.each([
  { change: "demote", owners: 1, outcome: "last_owner" },
  { change: "remove", owners: 1, outcome: "last_owner" },
  { change: "demote", owners: 2, outcome: "ok" },
  { change: "remove", owners: 2, outcome: "ok" },
])("$change an owner of $owners: $outcome", async ({ change, owners, outcome }) => {
  const team = await seedTeam(owners, 0);
  const [actorId = "", targetId = ""] = [team.owners[0], team.owners.at(-1)];
  const actor = userPrincipal(actorId, "actor@example.com");
  const result = await outcomeOf(
    change === "demote"
      ? updateMemberRoles(deps, actor, team.siteId, targetId, { roles: ["editor", "staff"] })
      : removeMember(deps, actor, team.siteId, targetId),
  );
  expect(result).toBe(outcome);
  const remainingOwners = await db
    .select()
    .from(siteMembers)
    .where(and(eq(siteMembers.siteId, team.siteId), sql`'owner' = any(${siteMembers.roles})`));
  expect(remainingOwners).toHaveLength(outcome === "ok" ? owners - 1 : owners);
});

it.each<[string, (key: Principal, siteId: string, userId: string) => Promise<unknown>]>([
  [
    "invite an owner",
    (key, siteId) =>
      createInvite(deps, key, siteId, { email: "someone@example.com", roles: ["owner"] }),
  ],
  [
    "make a member owner",
    (key, siteId, userId) => updateMemberRoles(deps, key, siteId, userId, { roles: ["owner"] }),
  ],
  ["remove a member", (key, siteId, userId) => removeMember(deps, key, siteId, userId)],
  [
    "withdraw an invitation",
    async (key, siteId) => {
      const admin = userPrincipal(crypto.randomUUID(), "admin@example.com", true);
      await createInvite(deps, admin, siteId, { email: "invited@example.com", roles: ["staff"] });
      const [invite] = await db
        .select()
        .from(siteInvites)
        .where(and(eq(siteInvites.siteId, siteId), isNull(siteInvites.revokedAt)));
      await revokeInvite(deps, key, siteId, invite?.id ?? "");
    },
  ],
])("a key needs both workspace:admin and members to %s", async (_name, change) => {
  const team = await seedTeam(1, 1);
  const as = (...scopes: Scope[]) =>
    change(keyPrincipal(workspaceId, scopes), team.siteId, team.editors[0] ?? "");
  for (const [scope, missing] of [
    ["workspace:admin", "members"],
    ["members", "workspace:admin"],
  ] as const)
    await expect(as(scope)).rejects.toMatchObject({
      code: "forbidden",
      details: { reason: "missing_scope", scope: missing },
    });
  expect(await outcomeOf(as("workspace:admin", "members"))).toBe("ok");
});

it("an invitation racing another to the same address leaves one open", async () => {
  const team = await seedTeam(1, 0);
  const owner = userPrincipal(team.owners[0] ?? "", "owner@example.com");
  const email = "pair@example.com";
  let commit = () => {};
  let inserted = () => {};
  const insertedSignal = new Promise<void>((resolve) => {
    inserted = resolve;
  });
  const racing = db.transaction(async (tx) => {
    await tx.insert(siteInvites).values({
      siteId: team.siteId,
      email,
      roles: ["owner"],
      tokenHash: "e".repeat(64),
      expiresAt: new Date(Date.now() + 86_400_000),
      createdBy: "test",
    });
    inserted();
    await new Promise<void>((resolve) => {
      commit = resolve;
    });
  });
  await insertedSignal;
  const creating = createInvite(deps, owner, team.siteId, { email, roles: ["editor"] });
  for (let i = 0; i < 100; i++) {
    const [waiting] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from pg_locks l join pg_stat_activity a on a.pid = l.pid
          where not l.granted and a.datname = current_database()`,
    );
    if ((waiting?.n ?? 0) > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  commit();
  await racing;
  await creating;
  const open = await db
    .select()
    .from(siteInvites)
    .where(and(eq(siteInvites.siteId, team.siteId), isNull(siteInvites.revokedAt)));
  expect(open).toHaveLength(1);
});

it.each([
  { name: "the invited address", invited: (guest: string) => guest, outcome: "ok" },
  {
    name: "the invited address in other case",
    invited: (guest: string) => guest.toUpperCase(),
    outcome: "ok",
  },
  {
    name: "another address",
    invited: () => "someone@example.com",
    outcome: "invite_email_mismatch",
  },
])("accepting an invitation signed in with $name: $outcome", async ({ invited, outcome }) => {
  const team = await seedTeam(1, 0);
  const owner = userPrincipal(team.owners[0] ?? "", "owner@example.com");
  const guest = await seedUser();
  if (guest.kind !== "user") throw new Error("Not a user");
  const { url } = await createInvite(deps, owner, team.siteId, {
    email: invited(guest.email),
    roles: ["editor"],
  });
  const token = url.split("/invite#")[1] ?? "";
  expect(await outcomeOf(acceptInvite(deps, guest, token))).toBe(outcome);
  const members = await db.select().from(siteMembers).where(eq(siteMembers.siteId, team.siteId));
  expect(members).toHaveLength(outcome === "ok" ? 2 : 1);
  if (outcome === "ok")
    expect(await outcomeOf(acceptInvite(deps, guest, token))).toBe("invite_used");
});

it("accepting an invitation as staff after becoming an editor keeps both roles", async () => {
  const team = await seedTeam(1, 0);
  const owner = userPrincipal(team.owners[0] ?? "", "owner@example.com");
  const guest = await seedUser();
  if (guest.kind !== "user") throw new Error("Not a user");
  const { url } = await createInvite(deps, owner, team.siteId, {
    email: guest.email,
    roles: ["staff"],
  });
  await db
    .insert(siteMembers)
    .values({ siteId: team.siteId, userId: guest.userId, roles: ["editor"] });
  await acceptInvite(deps, guest, url.split("/invite#")[1] ?? "");
  const [member] = await db
    .select({ roles: siteMembers.roles })
    .from(siteMembers)
    .where(and(eq(siteMembers.siteId, team.siteId), eq(siteMembers.userId, guest.userId)));
  expect(member?.roles).toEqual(["editor", "staff"]);
});
