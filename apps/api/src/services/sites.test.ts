import {
  apiKeys,
  createDb,
  domains,
  eq,
  media,
  siteMembers,
  sites,
  snapshots,
  users,
} from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  fakeCloudflare,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testApiConfig,
  testServices,
  testSettings,
  userPrincipal,
} from "../../test/support";
import { createApiKey } from "../auth/api-keys";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import type { ServiceDeps } from "./deps";
import { memoryMediaStorage } from "./media/storage";
import { addSection, listPages } from "./pages";
import {
  createSite,
  deleteSite,
  getSite,
  listSites,
  restoreSite,
  updateSiteSettings,
} from "./sites";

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

it("lists a site with its publish time, active primary domain and favicon's smallest WebP", async () => {
  const { siteId } = await seedSite(db, workspaceId, "listed");
  const [icon] = await db
    .insert(media)
    .values({
      siteId,
      kind: "image",
      sha256: "listed-icon",
      storageKey: `sites/${siteId}/media/icon/original.png`,
      mime: "image/png",
      byteSize: 1,
      variants: [192, 48].map((width) => ({
        format: "webp" as const,
        width,
        height: width,
        byteSize: 1,
        storageKey: `sites/${siteId}/media/icon/w${width}.webp`,
      })),
    })
    .returning();
  const [snapshot] = await db
    .insert(snapshots)
    .values({ siteId, number: 1, document: {} as never, createdBy: "test" })
    .returning();
  if (!icon || !snapshot) throw new Error("No seed");
  await db
    .update(sites)
    .set({
      publishedSnapshotId: snapshot.id,
      settings: { ...testSettings("listed"), favicon: { mediaId: icon.id } },
    })
    .where(eq(sites.id, siteId));
  await db.insert(domains).values([
    { siteId, hostname: "listed.no", kind: "external", status: "active", isPrimary: true },
    { siteId, hostname: "old-listed.no", kind: "external", status: "failed" },
  ]);

  const listed = (await listSites(deps, principal)).filter((s) => s.id === siteId);
  expect(listed).toEqual([
    expect.objectContaining({
      publishedAt: snapshot.createdAt.toISOString(),
      primaryDomain: "listed.no",
      favicon: { mediaId: icon.id, variant: "w48.webp" },
    }),
  ]);
});

it.each([
  { name: "a claimed site", claimed: true, archived: true, outcome: "claimed" },
  { name: "a site nobody claimed", claimed: false, archived: true, outcome: "draft" },
  { name: "a site that is not archived", claimed: false, archived: false, outcome: "conflict" },
])("restoring $name: $outcome", async ({ claimed, archived, outcome }) => {
  const { siteId } = await seedSite(db, workspaceId, `restore-${claimed}-${archived}`);
  await db
    .update(sites)
    .set({
      status: archived ? "archived" : claimed ? "claimed" : "draft",
      claimedAt: claimed ? new Date() : null,
    })
    .where(eq(sites.id, siteId));
  const result = await restoreSite(deps, principal, siteId).then(
    (site) => site.status,
    (error: unknown) => (error instanceof AppError ? error.code : error),
  );
  expect(result).toBe(outcome);
});

describe("deleting a site", () => {
  const cases = [
    { who: "a platform admin", archived: true, outcome: "deleted" },
    { who: "an owner", archived: true, outcome: "forbidden:platform_admin_only" },
    { who: "a key with every scope", archived: true, outcome: "forbidden:people_only" },
    { who: "a platform admin", archived: false, outcome: "conflict:site_not_archived" },
    {
      who: "a platform admin",
      archived: true,
      cloudflareDown: true,
      outcome: "conflict:domains_not_released",
    },
  ] as const;

  it.each(cases)("by $who, archived $archived: $outcome", async (testCase) => {
    const slug = `delete-${cases.indexOf(testCase)}`;
    const { siteId } = await seedSite(db, workspaceId, slug);
    if (testCase.archived)
      await db.update(sites).set({ status: "archived" }).where(eq(sites.id, siteId));
    const [owner] = await db
      .insert(users)
      .values({ provider: "test", subject: slug, email: `${slug}@example.com` })
      .returning();
    if (!owner) throw new Error("No user");
    await db.insert(siteMembers).values({ siteId, userId: owner.id, roles: ["owner"] });
    const { apiKey } = await createApiKey(
      db,
      { kind: "system", name: "test" },
      {
        workspaceId,
        name: slug,
        scopes: ["content:read"],
        siteId,
      },
    );
    const storage = memoryMediaStorage();
    await storage.put(`sites/${siteId}/thumbnail.webp`, new Uint8Array([1]), {
      contentType: "image/webp",
      contentLength: 1,
    });
    const cloudflare = fakeCloudflare();
    if ("cloudflareDown" in testCase) {
      const hostname = await cloudflare.create(`${slug}.no`);
      await db.insert(domains).values({
        siteId,
        hostname: `${slug}.no`,
        kind: "custom",
        status: "active",
        cloudflareId: hostname.id,
      });
      cloudflare.failRemoves = true;
    }
    const by: Record<(typeof cases)[number]["who"], Principal> = {
      "a platform admin": userPrincipal(crypto.randomUUID(), "admin@example.com", true),
      "an owner": userPrincipal(owner.id, owner.email),
      "a key with every scope": keyPrincipal(workspaceId, allScopes),
    };

    const result = await deleteSite(
      {
        ...deps,
        storage,
        domains: { ...deps.domains, cloudflare },
      },
      by[testCase.who],
      siteId,
    ).then(
      () => "deleted",
      (error: unknown) =>
        error instanceof AppError
          ? `${error.code}:${(error.details as { reason?: string }).reason}`
          : error,
    );
    expect(result).toBe(testCase.outcome);
    const gone = result === "deleted";
    expect(await db.select().from(sites).where(eq(sites.id, siteId))).toHaveLength(gone ? 0 : 1);
    expect(await db.select().from(apiKeys).where(eq(apiKeys.id, apiKey.id))).toHaveLength(
      gone ? 0 : 1,
    );
    expect(await storage.list(`sites/${siteId}/`)).toHaveLength(gone ? 0 : 1);
  });
});
