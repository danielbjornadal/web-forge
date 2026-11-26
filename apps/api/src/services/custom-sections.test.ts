import { and, createDb, customSections, eq, pages } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  fakeSandbox,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testServices,
} from "../../test/support";
import type { Principal } from "../auth/principal";
import { createRenderCache } from "./custom-render";
import { deleteCustomSection, saveCustomSection } from "./custom-sections";
import { createPreviewLink, getPreviewDocument } from "./preview";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
let principal: Principal;
let workspaceId: string;

const fields = { title: { kind: "text", label: "Title", required: true } };
const board = (slug: string, revision?: number) => ({
  slug,
  name: "Price board",
  fields,
  source: "export default function Board({ title }: Props) { return <h2>{title}</h2>; }",
  ...(revision !== undefined && { revision }),
});

function servicesWith(sandbox = fakeSandbox()) {
  return {
    sandbox,
    deps: testServices(db, { customSections: { sandbox, cache: createRenderCache() } }),
  };
}

async function placeOnHome(homeId: string, slug: string) {
  await db
    .update(pages)
    .set({
      doc: { sections: [{ id: "board", type: `custom:${slug}`, props: { title: "Kaker" } }] },
    })
    .where(eq(pages.id, homeId));
}

beforeAll(async () => {
  await truncateAll(db);
  workspaceId = await seedWorkspace(db, "custom");
  principal = keyPrincipal(workspaceId, allScopes);
});
afterAll(() => close());

it("stores the bundle and CSS of a compiled section and bumps its revision on a change", async () => {
  const { siteId } = await seedSite(db, workspaceId, "stores");
  const { deps } = servicesWith();
  await saveCustomSection(deps, principal, siteId, board("price-board"));
  const saved = await saveCustomSection(deps, principal, siteId, board("price-board", 1));

  const [row] = await db
    .select()
    .from(customSections)
    .where(and(eq(customSections.siteId, siteId), eq(customSections.slug, "price-board")));
  expect(saved.customSection.revision).toBe(2);
  expect(row).toMatchObject({
    compiled: "(function(){})()",
    css: expect.stringContaining("@layer utilities"),
    status: "ready",
    revision: 2,
  });
});

it("refuses source that does not compile with the sandbox's diagnostics", async () => {
  const { siteId } = await seedSite(db, workspaceId, "diagnostics");
  const { sandbox, deps } = servicesWith();
  const diagnostics = [
    {
      stage: "types" as const,
      message: "Property 'size' does not exist",
      line: 1,
      column: 60,
      code: "TS2339",
    },
  ];
  sandbox.compile.mockResolvedValueOnce({ ok: false, diagnostics });

  await expect(saveCustomSection(deps, principal, siteId, board("broken"))).rejects.toMatchObject({
    code: "invalid_custom_section",
    details: { diagnostics },
  });
  expect(await db.select().from(customSections).where(eq(customSections.siteId, siteId))).toEqual(
    [],
  );
});

it("refuses a save with a stale revision", async () => {
  const { siteId } = await seedSite(db, workspaceId, "stale");
  const { deps } = servicesWith();
  await saveCustomSection(deps, principal, siteId, board("price-board"));
  await saveCustomSection(deps, principal, siteId, board("price-board", 1));

  await expect(
    saveCustomSection(deps, principal, siteId, board("price-board", 1)),
  ).rejects.toMatchObject({ code: "revision_conflict", details: { currentRevision: 2 } });
});

it("refuses to delete a custom section a page uses", async () => {
  const { siteId, homeId } = await seedSite(db, workspaceId, "in-use");
  const { deps } = servicesWith();
  await saveCustomSection(deps, principal, siteId, board("price-board"));
  await placeOnHome(homeId, "price-board");

  await expect(deleteCustomSection(deps, principal, siteId, "price-board")).rejects.toMatchObject({
    code: "custom_section_in_use",
    details: { usages: [{ pageId: homeId, pagePath: "/", sectionId: "board" }] },
  });
});

it("answers a preview whose renders run out of time with a timeout issue instead of HTML", async () => {
  const { siteId, homeId } = await seedSite(db, workspaceId, "slow");
  const sandbox = fakeSandbox();
  const deps = testServices(db, {
    customSections: { sandbox, cache: createRenderCache(), previewBudgetMs: 50 },
  });
  await saveCustomSection(deps, principal, siteId, board("price-board"));
  await placeOnHome(homeId, "price-board");
  sandbox.renderBatch.mockReturnValue(new Promise(() => {}));
  const { token } = await createPreviewLink(deps, principal, siteId, {});

  const preview = await getPreviewDocument(deps, token);
  expect(preview.document.rendered?.board).toBeUndefined();
  expect(preview.issues).toEqual([
    expect.objectContaining({ code: "custom_render_failed", reason: "timeout" }),
  ]);
});

it("renders an unchanged preview from the cache", async () => {
  const { siteId, homeId } = await seedSite(db, workspaceId, "cached");
  const { sandbox, deps } = servicesWith();
  await saveCustomSection(deps, principal, siteId, board("price-board"));
  await placeOnHome(homeId, "price-board");
  const { token } = await createPreviewLink(deps, principal, siteId, {});

  const first = await getPreviewDocument(deps, token);
  const second = await getPreviewDocument(deps, token);
  expect(second.document.rendered).toEqual(first.document.rendered);
  expect(first.document.rendered?.board).toContain("Kaker");
  expect(sandbox.renderBatch).toHaveBeenCalledTimes(1);
});
