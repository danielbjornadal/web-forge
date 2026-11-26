import { type Database, newPreviewToken, pages, sites, workspaces } from "@forge/db";
import { defaultThemeTokens, type SiteSettings } from "@forge/schema";
import { pino } from "pino";
import type { Principal, Scope } from "../src/auth/principal";
import { knownTemplates, type ServiceDeps } from "../src/services/deps";
import { memoryMediaStorage } from "../src/services/media/storage";

const fallbackUrl = "postgres://forge:forge@localhost:55432/forge_api_test";

/**
 * The database of the API tests: API_TEST_DATABASE_URL, or `forge_api_test` of
 * docker-compose.yml. Its name must end in `_test`, since tests empty it. It is not the
 * database of the db tests, which run at the same time and empty theirs.
 */
export function apiTestDatabaseUrl(): string {
  const url = process.env.API_TEST_DATABASE_URL || fallbackUrl;
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith("_test"))
    throw new Error(`API_TEST_DATABASE_URL must name a database ending in _test, not "${name}"`);
  return url;
}

export const testSigningSecret = "test-preview-signing-secret-0123456789abcdef";

/** Service dependencies for tests: the given database, files in memory, a silent logger. */
export function testServices(db: Database, overrides: Partial<ServiceDeps> = {}): ServiceDeps {
  return {
    db,
    storage: memoryMediaStorage(),
    logger: pino({ level: "silent" }),
    clock: { now: () => new Date() },
    templates: knownTemplates,
    preview: { signingSecret: testSigningSecret, baseUrl: "http://preview.localhost:3200" },
    studio: { url: "http://studio.localhost:5173" },
    media: {
      maxBytes: {
        image: 1024 * 1024,
        document: 1024 * 1024,
        audio: 1024 * 1024,
        video: 1024 * 1024,
      },
      maxImagePixels: 10_000_000,
      fetch: { timeoutMs: 5000, extraPorts: [], allowPrivate: false },
    },
    ...overrides,
  };
}

export function testSettings(name: string): SiteSettings {
  return { name, templateId: "classic", locale: "nb-NO", theme: defaultThemeTokens };
}

export async function seedWorkspace(db: Database, slug: string): Promise<string> {
  const [row] = await db.insert(workspaces).values({ slug, name: slug }).returning();
  if (!row) throw new Error("No workspace");
  return row.id;
}

/** A site with an empty home page. */
export async function seedSite(
  db: Database,
  workspaceId: string,
  slug: string,
): Promise<{ siteId: string; homeId: string }> {
  const [site] = await db
    .insert(sites)
    .values({
      workspaceId,
      slug,
      name: slug,
      settings: testSettings(slug),
      previewToken: newPreviewToken(),
    })
    .returning();
  if (!site) throw new Error("No site");
  const [home] = await db
    .insert(pages)
    .values({ siteId: site.id, path: "/", title: "Hjem", doc: { sections: [] } })
    .returning();
  if (!home) throw new Error("No page");
  return { siteId: site.id, homeId: home.id };
}

export function keyPrincipal(
  workspaceId: string,
  scopes: Scope[],
  siteId: string | null = null,
): Principal {
  return { kind: "api_key", keyId: crypto.randomUUID(), workspaceId, scopes, siteId };
}

export const allScopes: Scope[] = [
  "sites:read",
  "sites:write",
  "media:write",
  "publish",
  "workspace:admin",
];
