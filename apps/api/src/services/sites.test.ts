import { createDb, domains } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testApiConfig,
  testServices,
} from "../../test/support";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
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

it.each([
  { name: "a built-in reserved slug", input: { name: "Post", slug: "mail" }, outcome: "conflict" },
  {
    name: "a slug of SITES_RESERVED_SLUGS",
    input: { name: "K", slug: "kript" },
    outcome: "conflict",
  },
  {
    name: "the label of the preview host",
    input: { name: "Forhåndsvisning", slug: "preview" },
    outcome: "conflict",
  },
  { name: "a business named after a reserved slug", input: { name: "Mail" }, outcome: "mail-2" },
  {
    name: "a slug whose address is a domain",
    input: { name: "Butikk", slug: "butikk" },
    held: "butikk",
    outcome: "conflict",
  },
  {
    name: "a business named after a domain's label",
    input: { name: "Bakeri" },
    held: "bakeri",
    outcome: "bakeri-2",
  },
])("creating a site with $name: $outcome", async ({ input, held, outcome }) => {
  const { sites: siteSettings } = testApiConfig({
    SITES_BASE_URL: "https://sites.test",
    PREVIEW_BASE_URL: "https://preview.sites.test",
    SITES_RESERVED_SLUGS: "kript",
  });
  if (held) {
    const holder = await seedSite(db, workspaceId, `holder-${held}`);
    await db.insert(domains).values({
      siteId: holder.siteId,
      hostname: `${held}.sites.test`,
      kind: "external",
      status: "active",
    });
  }
  const result = await createSite({ ...deps, sites: siteSettings }, principal, input).then(
    (site) => site.slug,
    (error: unknown) => (error instanceof AppError ? error.code : error),
  );
  expect(result).toBe(outcome);
});
