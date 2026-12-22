import { claimLinks, createDb, eq, siteMembers, sites, users } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testServices,
  userPrincipal,
} from "../../test/support";
import { createApiKey, revokeApiKey } from "../auth/api-keys";
import type { Actor, Principal, Scope } from "../auth/principal";
import { AppError } from "../errors";
import { createClaimLink, listClaimLinks, redeemClaim, revokeClaimLinks } from "./claims";
import type { ServiceDeps } from "./deps";
import { hashLinkToken } from "./ids";
import { acceptInvite, createInvite, removeMember, updateMemberRoles } from "./members";
import { getSite } from "./sites";

const system: Actor = { kind: "system", name: "test" };

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
let deps: ServiceDeps;
let workspaceId: string;
let principal: Principal;
let person: Principal;
let personId: string;

let siteCount = 0;
const nextSlug = () => `claims-${++siteCount}`;

const DAY = 86_400_000;
const daysAgo = (days: number): Pick<ServiceDeps, "clock"> => ({
  clock: { now: () => new Date(Date.now() - days * DAY) },
});
const tokenOf = (url: string) => url.split("/claim#")[1] ?? "";

beforeAll(async () => {
  await truncateAll(db);
  deps = testServices(db);
  workspaceId = await seedWorkspace(db, "claims");
  principal = keyPrincipal(workspaceId, allScopes);
  const [user] = await db
    .insert(users)
    .values({ provider: "test", subject: "owner", email: "owner@example.com" })
    .returning();
  personId = user?.id ?? "";
  person = userPrincipal(personId, "owner@example.com");
});
afterAll(() => close());

it.each([
  {
    name: "a new link revokes the unused one before it",
    arrange: async (siteId: string) => {
      await createClaimLink(deps, principal, siteId);
      await createClaimLink(deps, principal, siteId);
    },
    statuses: ["active", "revoked"],
  },
  {
    name: "a used link stays used when a new one is made",
    arrange: async (siteId: string) => {
      const { claimLink } = await createClaimLink(deps, principal, siteId);
      await db
        .update(claimLinks)
        .set({ usedAt: new Date() })
        .where(eq(claimLinks.id, claimLink.id));
      await createClaimLink(deps, principal, siteId);
    },
    statuses: ["active", "used"],
  },
  {
    name: "a link past its lifetime is expired",
    arrange: async (siteId: string) => {
      await createClaimLink({ ...deps, ...daysAgo(15) }, principal, siteId, { ttlDays: 14 });
    },
    statuses: ["expired"],
  },
  {
    name: "a new link of another site leaves this site's link alone",
    arrange: async (siteId: string, otherSiteId: string) => {
      await createClaimLink(deps, principal, siteId);
      await createClaimLink(deps, principal, otherSiteId);
    },
    statuses: ["active"],
  },
])("lists claim links: $name", async ({ arrange, statuses }) => {
  const { siteId } = await seedSite(db, workspaceId, nextSlug());
  const { siteId: otherSiteId } = await seedSite(db, workspaceId, nextSlug());
  await arrange(siteId, otherSiteId);
  const links = await listClaimLinks(deps, principal, siteId);
  expect(links.map((link) => link.status)).toEqual(statuses);
});

it("stores only the hash of the token in the link", async () => {
  const { siteId } = await seedSite(db, workspaceId, nextSlug());
  const { url } = await createClaimLink(deps, principal, siteId);
  const token = tokenOf(url);
  expect(token).toMatch(/^[a-z2-7]{52}$/);
  const rows = await db.select().from(claimLinks).where(eq(claimLinks.siteId, siteId));
  expect(rows).toEqual([expect.objectContaining({ tokenHash: hashLinkToken(token) })]);
  expect(JSON.stringify(rows)).not.toContain(token);
});

type RedeemRow = {
  name: string;
  /** Prepares the site and returns the token to redeem. */
  arrange: (siteId: string) => Promise<string>;
  outcome: string;
};

const newLink = async (siteId: string, input = {}, extra: Partial<ServiceDeps> = {}) =>
  tokenOf((await createClaimLink({ ...deps, ...extra }, principal, siteId, input)).url);

it.each<RedeemRow>([
  { name: "a valid link", arrange: (siteId) => newLink(siteId), outcome: "redeemed" },
  {
    name: "a link for the person's address",
    arrange: (siteId) => newLink(siteId, { email: "Owner@Example.com" }),
    outcome: "redeemed",
  },
  {
    name: "an expired link",
    arrange: (siteId) => newLink(siteId, { ttlDays: 1 }, daysAgo(2)),
    outcome: "claim_expired",
  },
  {
    name: "a used link",
    arrange: async (siteId) => {
      const token = await newLink(siteId);
      await db.update(claimLinks).set({ usedAt: new Date() }).where(eq(claimLinks.siteId, siteId));
      return token;
    },
    outcome: "claim_used",
  },
  {
    name: "a revoked link",
    arrange: async (siteId) => {
      const token = await newLink(siteId);
      await revokeClaimLinks(deps, principal, siteId);
      return token;
    },
    outcome: "claim_used",
  },
  {
    name: "a link for another address",
    arrange: (siteId) => newLink(siteId, { email: "someone@example.com" }),
    outcome: "claim_email_mismatch",
  },
  {
    name: "a link to a site where the person is an editor",
    arrange: async (siteId) => {
      await db.insert(siteMembers).values({ siteId, userId: personId, roles: ["editor"] });
      return newLink(siteId);
    },
    outcome: "redeemed",
  },
  { name: "an unknown token", arrange: async () => "a".repeat(52), outcome: "not_found" },
])("redeeming $name: $outcome", async ({ arrange, outcome }) => {
  const { siteId } = await seedSite(db, workspaceId, nextSlug());
  const token = await arrange(siteId);
  const result = await redeemClaim(deps, person, token).then(
    () => "redeemed",
    (error: unknown) => (error instanceof AppError ? error.code : error),
  );
  expect(result).toBe(outcome);

  const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
  const members = await db.select().from(siteMembers).where(eq(siteMembers.siteId, siteId));
  const { hostLabel } = await getSite(deps, principal, siteId);
  if (outcome === "redeemed") {
    expect(site).toMatchObject({
      status: "claimed",
      claimedAt: expect.any(Date),
      liveAt: expect.any(Date),
    });
    expect(hostLabel).toBe(site?.slug);
    expect(members.map((m) => m.roles[0])).toEqual(["owner"]);
    const links = await listClaimLinks(deps, principal, siteId);
    expect(links.map((l) => l.status)).toEqual(["used"]);
  } else {
    expect(site?.status).toBe("draft");
    expect(hostLabel).toBe(`${site?.slug}-${site?.previewToken}`);
    expect(members.filter((m) => m.roles.includes("owner"))).toEqual([]);
  }
});

it.each([
  { who: "an API key", actor: () => principal },
  { who: "the CLI", actor: () => system },
])("refuses $who a claim link for a site that is claimed", async ({ actor }) => {
  const { siteId } = await seedSite(db, workspaceId, nextSlug());
  await db.update(sites).set({ status: "claimed" }).where(eq(sites.id, siteId));
  const error = await createClaimLink(deps, actor(), siteId).catch((e: unknown) => e);
  expect(error).toMatchObject({ code: "conflict", details: { reason: "site_claimed" } });
});

it.each([
  {
    name: "the API key that created it is revoked",
    act: async (siteId: string) => {
      const { apiKey } = await createApiKey(db, system, {
        workspaceId,
        name: "agent",
        scopes: ["workspace:admin"],
      });
      const key: Principal = {
        kind: "api_key",
        keyId: apiKey.id,
        workspaceId,
        scopes: apiKey.scopes as Scope[],
        siteId: null,
      };
      const { url } = await createClaimLink(deps, key, siteId);
      await revokeApiKey(db, system, apiKey.id);
      return { claim: tokenOf(url), invite: null };
    },
  },
  ...(["removed", "made an editor"] as const).map((change) => ({
    name: `the owner who created it is ${change}`,
    act: async (siteId: string) => {
      const [leaver, stayer] = await db
        .insert(users)
        .values([
          { provider: "test", subject: `leaver-${siteId}`, email: `leaver-${siteId}@example.com` },
          { provider: "test", subject: `stayer-${siteId}`, email: `stayer-${siteId}@example.com` },
        ])
        .returning();
      if (!leaver || !stayer) throw new Error("No users");
      await db.insert(siteMembers).values([
        { siteId, userId: leaver.id, roles: ["owner"] },
        { siteId, userId: stayer.id, roles: ["owner"] },
      ]);
      const asLeaver = userPrincipal(leaver.id, leaver.email);
      const { url } = await createClaimLink(deps, asLeaver, siteId);
      const invite = await createInvite(deps, asLeaver, siteId, {
        email: "owner@example.com",
        roles: ["editor"],
      });
      const asStayer = userPrincipal(stayer.id, stayer.email);
      if (change === "removed") await removeMember(deps, asStayer, siteId, leaver.id);
      else await updateMemberRoles(deps, asStayer, siteId, leaver.id, { roles: ["editor"] });
      return { claim: tokenOf(url), invite: invite.url.split("/invite#")[1] ?? "" };
    },
  })),
])("links stop working once $name", async ({ act }) => {
  const { siteId } = await seedSite(db, workspaceId, nextSlug());
  const { claim, invite } = await act(siteId);
  const codeOf = (error: unknown) => (error instanceof AppError ? error.code : error);
  expect(await redeemClaim(deps, person, claim).then(() => "redeemed", codeOf)).toBe("claim_used");
  if (invite)
    expect(await acceptInvite(deps, person, invite).then(() => "accepted", codeOf)).toBe(
      "invite_used",
    );
});

it("refuses to redeem a link to a site claimed since the link was made", async () => {
  const { siteId } = await seedSite(db, workspaceId, nextSlug());
  const token = await newLink(siteId);
  await db.update(sites).set({ status: "claimed" }).where(eq(sites.id, siteId));
  const error = await redeemClaim(deps, person, token).catch((e: unknown) => e);
  expect(error).toMatchObject({ code: "claim_used" });
  const members = await db.select().from(siteMembers).where(eq(siteMembers.siteId, siteId));
  expect(members).toEqual([]);
});

it("revokes the site's other unused links on redemption", async () => {
  const { siteId } = await seedSite(db, workspaceId, nextSlug());
  const token = await newLink(siteId);
  await db.insert(claimLinks).values({
    siteId,
    tokenHash: "f".repeat(64),
    expiresAt: new Date(Date.now() + DAY),
    createdBy: "test",
  });
  await redeemClaim(deps, person, token);
  const links = await listClaimLinks(deps, principal, siteId);
  expect(links.map((l) => l.status).sort()).toEqual(["revoked", "used"]);
});
