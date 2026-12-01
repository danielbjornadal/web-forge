import { createDb } from "@forge/db";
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
import { addSection, listPages } from "./pages";
import { createSite, getSite, updateSiteSettings } from "./sites";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
let deps: ServiceDeps;
let workspaceId: string;
let principal: Principal;

beforeAll(async () => {
  await truncateAll(db);
  deps = testServices(db);
  workspaceId = await seedWorkspace(db, "sites");
  principal = keyPrincipal(workspaceId, allScopes);
});
afterAll(() => close());

it.each([
  { name: "without a draft revision", sendStale: false, outcome: "applied" },
  {
    name: "with the revision read before a page edit",
    sendStale: true,
    outcome: "revision_conflict",
  },
])("after a page edit, a settings update $name is $outcome", async ({ sendStale, outcome }) => {
  const { siteId, homeId } = await seedSite(db, workspaceId, `settings-${sendStale}`);
  const read = await getSite(deps, principal, siteId);
  await addSection(deps, principal, siteId, homeId, {
    revision: 1,
    section: { type: "hero", props: { heading: "Velkommen" } },
  });

  const result = await updateSiteSettings(deps, principal, siteId, {
    ...(sendStale && { draftRevision: read.draftRevision }),
    settings: { name: "Frisør Bryggen" },
  }).then(
    () => "applied",
    (e: { code?: string }) => e.code,
  );
  expect(result).toBe(outcome);
});

it("stores the home page's title and description given when the site is created", async () => {
  const site = await createSite(deps, principal, {
    name: "Zikk Zaks",
    home: { title: "Zikk Zaks – frisør i Mo i Rana", description: "Klipp og farge i sentrum." },
  });
  expect(await listPages(deps, principal, site.id)).toMatchObject([
    {
      path: "/",
      title: "Zikk Zaks – frisør i Mo i Rana",
      description: "Klipp og farge i sentrum.",
    },
  ]);
});
