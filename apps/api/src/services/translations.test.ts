import { createDb, eq, pages, sites } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import type { SiteLocale } from "@forge/schema";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testServices,
  testSettings,
} from "../../test/support";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import type { ServiceDeps } from "./deps";
import { getSnapshot, publishSite } from "./publish";
import { getTranslations, updateTranslations } from "./translations";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 4 });
let deps: ServiceDeps;
let principal: Principal;
let workspaceId: string;

beforeAll(async () => {
  await truncateAll(db);
  deps = testServices(db);
  workspaceId = await seedWorkspace(db, "translations");
  principal = keyPrincipal(workspaceId, allScopes);
});
afterAll(() => close());

const hero = (heading: string) => ({ id: "hero", type: "hero" as const, props: { heading } });

/** A site in bokmål with English (live) and nynorsk (not live), and a hero on its home page. */
async function multilingualSite(slug: string) {
  const { siteId, homeId } = await seedSite(db, workspaceId, slug);
  await db
    .update(sites)
    .set({
      settings: {
        ...testSettings(slug),
        languages: [
          { locale: "en-GB", live: true },
          { locale: "nn-NO", live: false },
        ],
      },
    })
    .where(eq(sites.id, siteId));
  await db
    .update(pages)
    .set({ doc: { sections: [hero("Ferskt brød")] } })
    .where(eq(pages.id, homeId));
  const [about] = await db
    .insert(pages)
    .values({ siteId, path: "/om-oss", title: "Om oss", doc: { sections: [] }, position: 1 })
    .returning({ id: pages.id });
  return { siteId, homeId, aboutId: about?.id ?? "" };
}

async function keyOf(siteId: string, source: string) {
  const view = await getTranslations(deps, principal, siteId);
  const entry = view.texts.find((text) => text.source === source);
  if (!entry) throw new Error(`No text ${source}`);
  return entry.key;
}

const translate = (siteId: string, key: string, locale: SiteLocale, value: string) =>
  updateTranslations(deps, principal, siteId, { texts: [{ key, locale, value }] });

it("keeps the translations sent one by one", async () => {
  const { siteId } = await multilingualSite("merge");
  await translate(siteId, await keyOf(siteId, "Ferskt brød"), "en-GB", "Fresh bread");
  const view = await translate(siteId, await keyOf(siteId, "Hjem"), "en-GB", "Home");
  expect(view.texts.map((text) => [text.source, text.translations["en-GB"]])).toEqual([
    ["Hjem", "Home"],
    ["Ferskt brød", "Fresh bread"],
    ["Om oss", undefined],
  ]);
  expect(view.languages[0]).toMatchObject({ locale: "en-GB", translated: 2, total: 3 });
});

type Refused = (ids: { key: string; aboutId: string }) => Parameters<typeof updateTranslations>[3];

it.each<[string, Refused, unknown[]]>([
  [
    "a translation longer than its field takes",
    ({ key }) => ({ texts: [{ key, locale: "en-GB", value: "Fresh ".repeat(30) }] }),
    ["texts", 0, "value"],
  ],
  [
    "a key no text has",
    () => ({ texts: [{ key: "0000000000000000", locale: "en-GB", value: "Bread" }] }),
    ["texts", 0, "key"],
  ],
  [
    "a language the site does not have",
    ({ key }) => ({ texts: [{ key, locale: "nb-NO", value: "Brød" }] }),
    ["texts", 0, "locale"],
  ],
  [
    "an address that starts with the language's own prefix",
    ({ aboutId }) => ({ paths: [{ pageId: aboutId, locale: "en-GB", path: "/en/about-us" }] }),
    ["paths", 0, "path"],
  ],
])("refuses %s", async (_name, input, path) => {
  const { siteId, aboutId } = await multilingualSite(`refuse-${path.join("-")}`);
  const key = await keyOf(siteId, "Ferskt brød");
  const error = await updateTranslations(deps, principal, siteId, input({ key, aboutId })).catch(
    (e) => e,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).details).toContainEqual(expect.objectContaining({ path }));
});

it("offers the translation of an edited text as a suggestion", async () => {
  const { siteId, homeId } = await multilingualSite("suggest");
  await translate(siteId, await keyOf(siteId, "Ferskt brød"), "en-GB", "Fresh bread");
  await db
    .update(pages)
    .set({ doc: { sections: [hero("Nybakt brød")] } })
    .where(eq(pages.id, homeId));
  const view = await getTranslations(deps, principal, siteId);
  const edited = view.texts.find((text) => text.source === "Nybakt brød");
  expect(edited?.translations).toEqual({});
  expect(edited?.suggestions).toEqual({ "en-GB": "Fresh bread" });
});

it("publishes the translations in use of live languages only", async () => {
  const { siteId, homeId } = await multilingualSite("publish");
  const key = await keyOf(siteId, "Ferskt brød");
  await translate(siteId, key, "en-GB", "Fresh bread");
  await translate(siteId, key, "nn-NO", "Ferskt brød");
  await translate(siteId, await keyOf(siteId, "Hjem"), "en-GB", "Home");
  await db
    .update(pages)
    .set({ title: "Forsiden", doc: { sections: [hero("Ferskt brød")] } })
    .where(eq(pages.id, homeId));
  const snapshot = await publishSite(deps, principal, siteId);
  const { document } = await getSnapshot(deps, principal, siteId, snapshot.id);
  expect(document.translations).toEqual({
    "en-GB": { texts: [{ source: "Ferskt brød", value: "Fresh bread" }] },
  });
});
