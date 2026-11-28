import { createDb, eq, pages } from "@forge/db";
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
import type { ServiceDeps } from "./deps";
import { publishSite, rollbackSite } from "./publish";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 4 });
let deps: ServiceDeps;
let principal: Principal;
let workspaceId: string;

beforeAll(async () => {
  await truncateAll(db);
  deps = testServices(db);
  workspaceId = await seedWorkspace(db, "publish");
  principal = keyPrincipal(workspaceId, allScopes);
});
afterAll(() => close());

it("refuses an invalid draft with its issues", async () => {
  const { siteId, homeId } = await seedSite(db, workspaceId, "invalid");
  await db
    .update(pages)
    .set({ doc: { sections: [{ id: "hero1", type: "hero", props: { eyebrow: "Nytt" } }] } })
    .where(eq(pages.id, homeId));

  const refusal = await publishSite(deps, principal, siteId).catch((e: unknown) => e);
  expect(refusal).toMatchObject({
    code: "invalid_document",
    details: {
      issues: [
        { code: "invalid_props", path: ["pages", 0, "sections", 0, "props", "heading"] },
      ],
    },
  });
});

it("gives concurrent publishes of one site distinct numbers", async () => {
  const { siteId } = await seedSite(db, workspaceId, "concurrent");
  const snapshots = await Promise.all([1, 2, 3].map(() => publishSite(deps, principal, siteId)));
  expect(snapshots.map((s) => s.number).sort()).toEqual([1, 2, 3]);
});

it("refuses to roll back to a snapshot of another site", async () => {
  const own = await seedSite(db, workspaceId, "own");
  const other = await seedSite(db, workspaceId, "other");
  await publishSite(deps, principal, own.siteId);
  const foreign = await publishSite(deps, principal, other.siteId);

  await expect(rollbackSite(deps, principal, own.siteId, foreign.id)).rejects.toMatchObject({
    code: "not_found",
  });
});
