import { createDb, dataSources, eq, pages, snapshots } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  fakeSandbox,
  fakeTransport,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testDataFetcher,
  testServices,
} from "../../test/support";
import type { Principal } from "../auth/principal";
import { createRenderCache } from "./custom-render";
import { saveCustomSection } from "./custom-sections";
import type { ServiceDeps } from "./deps";
import { getDraft, touchDraft } from "./draft";
import { liveContent } from "./live";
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

/**
 * A site with the data source `bookings` and, on its home page, a custom section
 * `availability` that reads it; the source's address answers `answer`.
 */
async function dataSite(slug: string, answer: { status?: number; body: string }) {
  const { siteId, homeId } = await seedSite(db, workspaceId, slug);
  const sandbox = fakeSandbox();
  const services = testServices(db, {
    customSections: { sandbox, cache: createRenderCache() },
    data: testDataFetcher(fakeTransport(() => answer).transport),
  });
  await db.insert(dataSources).values({
    siteId,
    slug: "bookings",
    name: "Bookings",
    url: `https://bookings.example/${slug}`,
    refreshSeconds: 60,
  });
  await saveCustomSection(services, principal, siteId, {
    slug: "availability",
    name: "Availability",
    fields: {},
    dataSources: ["bookings"],
    source: "export default () => null;",
  });
  await db
    .update(pages)
    .set({ doc: { sections: [{ id: "availability", type: "custom:availability", props: {} }] } })
    .where(eq(pages.id, homeId));
  return { siteId, sandbox, services };
}

it("publishes the data values, and the bundles of the sections that read them", async () => {
  const { siteId, sandbox, services } = await dataSite("data", { body: '{"available_today":46}' });
  const published = await publishOutcome(services, siteId);
  expect(published).toMatchObject({
    document: { data: { bookings: { value: { available_today: 46 } } } },
  });
  expect(sandbox.renderBatch.mock.calls[0]?.[0][0]?.context.data).toMatchObject({
    bookings: { value: { available_today: 46 } },
  });
  const [row] = await db.select().from(snapshots).where(eq(snapshots.siteId, siteId));
  expect(row?.bundles).toEqual({ availability: "(function(){})()" });
});

it("refuses a draft whose data source has no value", async () => {
  const { siteId, services } = await dataSite("no-data", { status: 503, body: "" });
  expect(await publishOutcome(services, siteId)).toMatchObject({
    code: "invalid_document",
    details: {
      issues: [{ code: "data_source_unavailable", reason: "status", path: ["dataSources", 0] }],
    },
  });
});

it("renders live content with the snapshot's bundle after the draft's section changed", async () => {
  const answer = { body: '{"available_today":46}' };
  const { siteId, sandbox, services } = await dataSite("live", answer);
  const snapshot = await publishSite(services, principal, siteId);
  sandbox.compile.mockResolvedValueOnce({
    ok: true,
    bundle: "(function(){ /* draft */ })()",
    css: "",
    propsType: "type Props = {};",
    sampleHtml: "<section></section>",
    warnings: [],
  });
  await saveCustomSection(services, principal, siteId, {
    slug: "availability",
    name: "Availability",
    fields: {},
    dataSources: ["bookings"],
    source: "export default () => 'draft';",
    revision: 1,
  });
  sandbox.renderBatch.mockClear();
  answer.body = '{"available_today":47}';
  const live = await liveContent(
    {
      ...services,
      data: testDataFetcher(fakeTransport(() => answer).transport, () => Date.now() + 61_000),
    },
    siteId,
    snapshot.id,
  );
  expect(live).toMatchObject({
    data: { bookings: { value: { available_today: 47 } } },
    rendered: { availability: expect.stringContaining('<section id="availability">') },
    maxAgeSeconds: 60,
  });
  const [item] = sandbox.renderBatch.mock.calls[0]?.[0] ?? [];
  expect(item?.bundle).toBe("(function(){})()");
  expect(item?.context.data).toMatchObject({ bookings: { value: { available_today: 47 } } });
});

it("keeps the published value of a source that fails after a restart", async () => {
  const { siteId, services } = await dataSite("restart", { body: '{"available_today":46}' });
  await publishSite(services, principal, siteId);
  const restarted = {
    ...services,
    data: testDataFetcher(fakeTransport(() => ({ status: 503, body: "" })).transport),
  };
  const draft = await getDraft(restarted, principal, siteId);
  expect(draft.issues).toEqual([]);
  expect(draft.document.data).toMatchObject({ bookings: { value: { available_today: 46 } } });
});

it("answers live content for the site's published snapshot only", async () => {
  const { siteId, services } = await dataSite("older", { body: '{"available_today":46}' });
  const older = await publishSite(services, principal, siteId);
  await publishSite(services, principal, siteId);
  await expect(liveContent(services, siteId, older.id)).rejects.toMatchObject({
    code: "not_found",
  });
});
