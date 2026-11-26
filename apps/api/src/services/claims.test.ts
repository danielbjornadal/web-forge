import { claimLinks, createDb, eq } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testServices,
} from "../../test/support";
import type { Principal } from "../auth/principal";
import { createClaimLink, hashClaimToken, listClaimLinks } from "./claims";
import type { ServiceDeps } from "./deps";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
let deps: ServiceDeps;
let workspaceId: string;
let principal: Principal;

let sites = 0;
const nextSlug = () => `claims-${++sites}`;

const DAY = 86_400_000;
const daysAgo = (days: number): Pick<ServiceDeps, "clock"> => ({
  clock: { now: () => new Date(Date.now() - days * DAY) },
});

beforeAll(async () => {
  await truncateAll(db);
  deps = testServices(db);
  workspaceId = await seedWorkspace(db, "claims");
  principal = keyPrincipal(workspaceId, allScopes);
});
afterAll(() => close());

it.each([
  {
    name: "a new link revokes the unused one before it",
    arrange: async (siteId: string) => {
      await createClaimLink(deps, principal, siteId);
      await createClaimLink(deps, principal, siteId);
    },
    statuses: ["active", "expired"],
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
  const token = url.split("/claim/")[1] ?? "";
  expect(token).toMatch(/^[a-z2-7]{52}$/);
  const rows = await db.select().from(claimLinks).where(eq(claimLinks.siteId, siteId));
  expect(rows).toEqual([expect.objectContaining({ tokenHash: hashClaimToken(token) })]);
  expect(JSON.stringify(rows)).not.toContain(token);
});
