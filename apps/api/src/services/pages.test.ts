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
import {
  addSection,
  createPage,
  deletePage,
  listPages,
  setPageSections,
  updateSection,
} from "./pages";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
let deps: ServiceDeps;
let workspaceId: string;
let principal: Principal;

beforeAll(async () => {
  await truncateAll(db);
  deps = testServices(db);
  workspaceId = await seedWorkspace(db, "pages");
  principal = keyPrincipal(workspaceId, allScopes);
});
afterAll(() => close());

it("refuses a section change made against a stale page revision", async () => {
  const { siteId, homeId } = await seedSite(db, workspaceId, "revisions");
  const hero = { type: "hero" as const, props: { heading: "Velkommen" } };

  const { page, sectionId } = await addSection(deps, principal, siteId, homeId, {
    revision: 1,
    section: hero,
  });
  expect(page.revision).toBe(2);

  const stale = await updateSection(deps, principal, siteId, homeId, sectionId, {
    revision: 1,
    props: { heading: "Hei" },
  }).catch((e: unknown) => e);
  expect(stale).toMatchObject({ code: "revision_conflict", details: { currentRevision: 2 } });
});

it.each([
  {
    name: "a stale revision",
    revision: 1,
    sections: [{ type: "hero", props: { heading: "Hei" } }],
    expected: { code: "revision_conflict", details: { currentRevision: 2 } },
  },
  {
    name: "an invalid section, naming its index",
    revision: 2,
    sections: [
      { type: "hero", props: { heading: "Hei" } },
      { type: "services", props: { items: [] } },
    ],
    expected: {
      code: "invalid_props",
      details: { issues: [expect.objectContaining({ path: ["sections", 1, "props", "items"] })] },
    },
  },
] as const)(
  "refuses replacing a page's sections with $name",
  async ({ revision, sections, expected }) => {
    const { siteId, homeId } = await seedSite(db, workspaceId, `set-${revision}`);
    const { page } = await setPageSections(deps, principal, siteId, homeId, {
      revision: 1,
      sections: [{ type: "hero", props: { heading: "Velkommen" } }],
    });
    expect(page.revision).toBe(2);
    const refused = await setPageSections(deps, principal, siteId, homeId, {
      revision,
      sections: [...sections],
    }).catch((e: unknown) => e);
    expect(refused).toMatchObject(expected);
  },
);

it("keeps page positions dense when pages are inserted and deleted", async () => {
  const { siteId } = await seedSite(db, workspaceId, "positions");
  const meny = await createPage(deps, principal, siteId, { path: "/meny", title: "Meny" });
  await createPage(deps, principal, siteId, { path: "/kontakt", title: "Kontakt" });
  await createPage(deps, principal, siteId, { path: "/om-oss", title: "Om oss", position: 1 });
  await createPage(deps, principal, siteId, { path: "/jobb", title: "Jobb", position: 99 });
  await deletePage(deps, principal, siteId, meny.id);

  const pages = await listPages(deps, principal, siteId);
  expect(pages.map((p) => [p.position, p.path])).toEqual([
    [0, "/"],
    [1, "/om-oss"],
    [2, "/kontakt"],
    [3, "/jobb"],
  ]);
});
