import { createDb, eq, pages } from "@forge/db";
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
import { saveCustomSection } from "./custom-sections";
import type { ServiceDeps } from "./deps";
import { touchDraft } from "./draft";
import { getSnapshot, publishSite, rollbackSite } from "./publish";
import type { RenderOutcome } from "./sandbox";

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

const boardSection = (title: string) => ({
  id: "board",
  type: "custom:board" as const,
  props: { title },
});

/** A site whose home page holds one custom section, with services on a fake sandbox. */
async function customSite(slug: string) {
  const { siteId, homeId } = await seedSite(db, workspaceId, slug);
  const sandbox = fakeSandbox();
  const custom = testServices(db, { customSections: { sandbox, cache: createRenderCache() } });
  await saveCustomSection(custom, principal, siteId, {
    slug: "board",
    name: "Board",
    fields: { title: { kind: "text", label: "Title" } },
    source: "export default () => null;",
  });
  await db
    .update(pages)
    .set({ doc: { sections: [boardSection("Kaker")] } })
    .where(eq(pages.id, homeId));
  return { siteId, homeId, sandbox, custom };
}

/** The published snapshot with its document, or the refusal. */
const publishOutcome = (services: ServiceDeps, siteId: string) =>
  publishSite(services, principal, siteId).then(
    (snapshot) => getSnapshot(services, principal, siteId, snapshot.id),
    (error: unknown) => error,
  );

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
      issues: [{ code: "invalid_props", path: ["pages", 0, "sections", 0, "props", "heading"] }],
    },
  });
});

it("gives concurrent publishes of one site distinct numbers", async () => {
  const { siteId } = await seedSite(db, workspaceId, "concurrent");
  const snapshots = await Promise.all([1, 2, 3].map(() => publishSite(deps, principal, siteId)));
  expect(snapshots.map((s) => s.number).sort()).toEqual([1, 2, 3]);
});

it.each<[string, RenderOutcome, object]>([
  [
    "stores the rendered HTML in the snapshot",
    { ok: true, html: '<section id="board">Kaker</section>' },
    { document: { rendered: { board: '<section id="board">Kaker</section>' } } },
  ],
  [
    "refuses a draft whose custom section fails to render",
    { ok: false, code: "runtime_error", message: "boom" },
    {
      code: "invalid_document",
      details: {
        issues: [
          {
            code: "custom_render_failed",
            reason: "runtime_error",
            path: ["pages", 0, "sections", 0],
          },
        ],
      },
    },
  ],
])("a publish with a custom section %s", async (_name, outcome, expected) => {
  const { siteId, sandbox, custom } = await customSite(`custom-${outcome.ok}`);
  sandbox.renderBatch.mockResolvedValue([outcome]);
  expect(await publishOutcome(custom, siteId)).toMatchObject(expected);
});

it.each<[string, number, object]>([
  [
    "publishes the draft as a write during its render left it",
    1,
    { document: { rendered: { board: "<section>Brød 1</section>" } } },
  ],
  [
    "refuses with draft_changed when the draft changes during both renders",
    2,
    { code: "draft_changed" },
  ],
])("a publish %s", async (_name, writes, expected) => {
  const { siteId, homeId, sandbox, custom } = await customSite(`changing-${writes}`);
  let renders = 0;
  sandbox.renderBatch.mockImplementation(async (items) => {
    renders++;
    if (renders <= writes)
      await db.transaction(async (tx) => {
        await touchDraft(tx, siteId);
        await tx
          .update(pages)
          .set({ doc: { sections: [boardSection(`Brød ${renders}`)] } })
          .where(eq(pages.id, homeId));
      });
    return items.map((item) => ({ ok: true, html: `<section>${item.props.title}</section>` }));
  });
  expect(await publishOutcome(custom, siteId)).toMatchObject(expected);
  expect(renders).toBe(2);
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
