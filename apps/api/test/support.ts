import { Readable } from "node:stream";
import {
  type Database,
  eq,
  newPreviewToken,
  pages,
  sessions,
  sites,
  users,
  workspaces,
} from "@forge/db";
import { defaultThemeTokens, type SiteSettings } from "@forge/schema";
import { pino } from "pino";
import { vi } from "vitest";
import type { Principal, Scope } from "../src/auth/principal";
import { createSession, SESSION_COOKIE } from "../src/auth/sessions";
import type { AuthSettings } from "../src/auth/settings";
import { loadApiConfig } from "../src/config";
import { AppError } from "../src/errors";
import type { CustomHostname, CustomHostnames } from "../src/services/cloudflare";
import { createRenderCache } from "../src/services/custom-render";
import { createDataFetcher } from "../src/services/data/fetcher";
import { knownTemplates, type ServiceDeps } from "../src/services/deps";
import type { Mailer, MailMessage } from "../src/services/forms/mailer";
import type { UrlFetchTransport } from "../src/services/media/fetch-url";
import { memoryMediaStorage } from "../src/services/media/storage";
import type {
  CompileRequest,
  CompileResult,
  RenderItem,
  RenderOutcome,
  SandboxClient,
} from "../src/services/sandbox";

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

export const testStudioOrigin = "http://studio.localhost:5173";

/** The API's settings from the variables it requires and `vars`, the way `main.ts` loads them. */
export function testApiConfig(vars: Record<string, string> = {}) {
  return loadApiConfig({
    DATABASE_URL: "postgres://forge:forge@localhost:5432/forge",
    S3_ENDPOINT: "http://localhost:9000",
    S3_ACCESS_KEY_ID: "key",
    S3_SECRET_ACCESS_KEY: "secret",
    S3_BUCKET: "bucket",
    PREVIEW_SIGNING_SECRET: "p".repeat(32),
    SESSION_SECRET: "s".repeat(32),
    FORMS_INTERNAL_TOKEN: "f".repeat(32),
    FORMS_IP_SALT: "i".repeat(32),
    SMTP_URL: "smtp://localhost:25",
    MAIL_FROM: "Web Forge <no-reply@example.com>",
    ...vars,
  });
}

/** Sign-in settings for tests: sessions without providers, unless a test passes its own. */
export function testAuth(overrides: Partial<AuthSettings> = {}): AuthSettings {
  return {
    sessionSecret: "test-session-secret-0123456789abcdef0123",
    platformAdminEmails: [],
    devLogin: false,
    secureCookies: true,
    studioOrigin: testStudioOrigin,
    providers: [],
    ...overrides,
  };
}

/** A user with a Studio session; returns the cookie header that carries it. */
export async function seedSession(
  db: Database,
  email: string,
  expiresAt?: Date,
): Promise<{ userId: string; cookie: string }> {
  const [user] = await db
    .insert(users)
    .values({ provider: "test", subject: email, email })
    .returning();
  if (!user) throw new Error("No user");
  const { token } = await createSession(db, user.id, new Date());
  if (expiresAt) await db.update(sessions).set({ expiresAt }).where(eq(sessions.userId, user.id));
  return { userId: user.id, cookie: `${SESSION_COOKIE}=${token}` };
}

export function userPrincipal(userId: string, email: string, isPlatformAdmin = false): Principal {
  return { kind: "user", userId, email, isPlatformAdmin };
}

export const testDataSettings = {
  timeoutMs: 5000,
  maxBytes: 256 * 1024,
  extraPorts: [],
  allowPrivate: false,
};

/**
 * DNS and HTTP for tests of fetches: every host resolves to a public address except
 * `internal.example`, and `answer` gives the response to each address. `requested` lists
 * the addresses requested, in order.
 */
export function fakeTransport(answer: (url: URL) => { status?: number; body: string }) {
  const requested: string[] = [];
  const transport: UrlFetchTransport = {
    async resolve(hostname) {
      return [
        { address: hostname === "internal.example" ? "10.0.0.5" : "93.184.216.34", family: 4 },
      ];
    },
    async request(url) {
      requested.push(url.href);
      const { status = 200, body } = answer(url);
      return { status, headers: {}, body: Readable.from([Buffer.from(body)]) };
    },
  };
  return { transport, requested };
}

/** A data fetcher on `transport`, with the clock `now` and the cache `limits` when given. */
export function testDataFetcher(
  transport: UrlFetchTransport,
  now?: () => number,
  limits?: { cacheBytes: number; ownerBytes: number },
) {
  return createDataFetcher(testDataSettings, {
    logger: pino({ level: "silent" }),
    transport,
    ...(now && { now }),
    ...(limits && { limits }),
  });
}

/** Cloudflare's custom hostnames in memory; `set` changes what Cloudflare reports. */
export function fakeCloudflare() {
  const byId = new Map<string, CustomHostname>();
  let gate: Promise<void> | null = null;
  const client = {
    cnameTarget: "customers.sites.test",
    creates: 0,
    async create(hostname: string) {
      client.creates++;
      await gate;
      if ([...byId.values()].some((h) => h.hostname === hostname))
        throw new AppError("conflict", "On the zone", { reason: "hostname_on_zone" });
      const created: CustomHostname = {
        id: crypto.randomUUID(),
        hostname,
        status: "pending",
        ssl: { status: "initializing" },
      };
      byId.set(created.id, created);
      return created;
    },
    async get(id: string) {
      return byId.get(id) ?? null;
    },
    async revalidate(id: string) {
      return byId.get(id) ?? null;
    },
    /** While true, every deletion fails as Cloudflare being unreachable. */
    failRemoves: false,
    async remove(id: string) {
      if (client.failRemoves)
        throw new AppError("cloudflare_failed", "Unreachable", { reason: "network" });
      byId.delete(id);
    },
    has: (hostname: string) => [...byId.values()].some((h) => h.hostname === hostname),
    set(hostname: string, status: string, sslStatus: string) {
      for (const h of byId.values())
        if (h.hostname === hostname) Object.assign(h, { status, ssl: { status: sslStatus } });
    },
    /** Holds every `create` until the returned function is called. */
    hold(): () => void {
      let release = () => {};
      gate = new Promise((resolve) => {
        release = () => {
          gate = null;
          resolve();
        };
      });
      return release;
    },
  } satisfies CustomHostnames & Record<string, unknown>;
  return client;
}

/** A mailer that keeps what it sends in `sent`. */
export function testMailer() {
  const sent: MailMessage[] = [];
  const mailer: Mailer = {
    async send(message) {
      sent.push(message);
    },
  };
  return { mailer, sent };
}

/** Service dependencies for tests: the given database, files in memory, a silent logger. */
export function testServices(db: Database, overrides: Partial<ServiceDeps> = {}): ServiceDeps {
  return {
    db,
    storage: memoryMediaStorage(),
    logger: pino({ level: "silent" }),
    clock: { now: () => new Date() },
    templates: knownTemplates,
    sites: {
      domain: "sites.test",
      urlTemplate: "https://{hostLabel}.sites.test",
      reservedSlugs: [],
    },
    preview: { signingSecret: testSigningSecret, baseUrl: "http://preview.localhost:3200" },
    studio: { url: testStudioOrigin },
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
    customSections: { sandbox: null, cache: createRenderCache() },
    data: createDataFetcher(testDataSettings, { logger: pino({ level: "silent" }) }),
    domains: {
      reservedDomains: ["studio.webforge.test"],
      cloudflare: null,
      managedDns: null,
      resolveTxt: async () => [],
    },
    mailer: testMailer().mailer,
    bookings: {
      retentionDays: 730,
      sitesBaseUrl: "http://sites.test",
      linkSecret: "test-booking-link-secret",
      rateLimits: { perIp: 5, perSite: 100 },
    },
    screenshot: null,
    ...overrides,
  };
}

/**
 * A sandbox that compiles every source to a fixed bundle and renders each section as
 * `<section id="<sectionId>">` with its props as JSON. Tests replace the functions.
 */
export function fakeSandbox() {
  return {
    compile: vi.fn(
      async (_request: CompileRequest): Promise<CompileResult> => ({
        ok: true,
        bundle: "(function(){})()",
        css: "@layer utilities { .text-primary { color: var(--color-primary); } }",
        propsType: "type Props = {};",
        sampleHtml: "<section></section>",
        warnings: [],
      }),
    ),
    renderBatch: vi.fn(
      async (items: RenderItem[]): Promise<RenderOutcome[]> =>
        items.map((item) => ({
          ok: true,
          html: `<section id="${item.context.sectionId}">${JSON.stringify(item.props)}</section>`,
        })),
    ),
  } satisfies SandboxClient;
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
  "bookings",
];
