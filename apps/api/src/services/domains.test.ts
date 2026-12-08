import { createDb, type Domain, domains, eq, siteMembers, sites, users } from "@forge/db";
import { findSiteByHostname } from "@forge/db/renderer";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  apiTestDatabaseUrl,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testApiConfig,
  testServices,
  userPrincipal,
} from "../../test/support";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import type { CustomHostname, CustomHostnames } from "./cloudflare";
import type { DnsRecord, ManagedDns, ManagedZone } from "./cloudflare-dns";
import type { ServiceDeps } from "./deps";
import {
  addDomain,
  cloudflareState,
  listDomains,
  refreshDomain,
  refreshDomains,
  removeDomain,
  setPrimaryDomain,
} from "./domains";
import { archiveSite } from "./sites";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 4 });
let workspaceId: string;
let siteCount = 0;
let userCount = 0;

/** Cloudflare's custom hostnames in memory; `set` changes what Cloudflare reports. */
function fakeCloudflare() {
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

const cloudflare = fakeCloudflare();

/** The records of the forge's own zone `managed.test` in memory. */
function fakeManagedDns() {
  const zone: ManagedZone = { id: "zone-managed", name: "managed.test" };
  const records = new Map<string, DnsRecord>();
  const client = {
    target: "tunnel.cfargotunnel.test",
    async findZone(hostname: string) {
      return hostname === zone.name || hostname.endsWith(`.${zone.name}`) ? zone : null;
    },
    async records(_zoneId: string, hostname: string) {
      return [...records.values()].filter((r) => r.name === hostname);
    },
    async createRecord(_zoneId: string, hostname: string): Promise<DnsRecord> {
      return client.put({ type: "CNAME", name: hostname, content: client.target, proxied: true });
    },
    async getRecord(_zoneId: string, id: string) {
      return records.get(id) ?? null;
    },
    async removeRecord(_zoneId: string, id: string) {
      records.delete(id);
    },
    put(record: Omit<DnsRecord, "id">): DnsRecord {
      const created = { ...record, id: crypto.randomUUID() };
      records.set(created.id, created);
      return created;
    },
    at: (hostname: string) => [...records.values()].filter((r) => r.name === hostname),
  } satisfies ManagedDns & Record<string, unknown>;
  return client;
}

const managedDns = fakeManagedDns();
/** TXT records by name, as the fake resolver answers them. */
const txt = new Map<string, string[][]>();

const { reservedDomains } = testApiConfig({
  SITES_BASE_URL: "https://sites.test",
  STUDIO_URL: "https://studio.webforge.test",
  PREVIEW_BASE_URL: "https://preview.sites.test",
  DOMAINS_RESERVED: "reserved.test",
}).domains;

const deps = (overrides: Partial<ServiceDeps> = {}) =>
  testServices(db, {
    domains: {
      reservedDomains,
      cloudflare,
      managedDns,
      resolveTxt: async (name) => {
        const records = txt.get(name);
        if (!records) throw Object.assign(new Error("No data"), { code: "ENODATA" });
        return records;
      },
    },
    ...overrides,
  });

const codeOf = (error: unknown) =>
  error instanceof AppError
    ? `${error.code}${(error.details as { reason?: string } | undefined)?.reason ? `:${(error.details as { reason: string }).reason}` : ""}`
    : error;

const outcomeOf = (promise: Promise<unknown>) => promise.then(() => "ok", codeOf);

async function seedPerson(): Promise<string> {
  const email = `person-${++userCount}@example.com`;
  const [user] = await db.insert(users).values({ googleSub: email, email }).returning();
  if (!user) throw new Error("No user");
  return user.id;
}

/** A site with an owner and an editor, claimed unless `claimed` is false. */
async function seedClaimedSite(claimed = true) {
  const { siteId } = await seedSite(db, workspaceId, `domains-${++siteCount}`);
  if (claimed) await db.update(sites).set({ status: "claimed" }).where(eq(sites.id, siteId));
  const ownerId = await seedPerson();
  const editorId = await seedPerson();
  await db.insert(siteMembers).values([
    { siteId, userId: ownerId, roles: ["owner"] },
    { siteId, userId: editorId, roles: ["editor"] },
  ]);
  return {
    siteId,
    owner: userPrincipal(ownerId, "owner@example.com"),
    editor: userPrincipal(editorId, "editor@example.com"),
  };
}

async function seedDomain(
  siteId: string,
  hostname: string,
  values: Partial<Domain> = {},
): Promise<Domain> {
  const [row] = await db
    .insert(domains)
    .values({ siteId, hostname, kind: "custom", status: "active", ...values })
    .returning();
  if (!row) throw new Error("No domain");
  return row;
}

const rowOf = async (id: string) => (await db.select().from(domains).where(eq(domains.id, id)))[0];

/** The value of the domain's `_forge-verify` record. */
const ownershipValue = (domain: { records: { purpose: string; value: string }[] }) =>
  domain.records.find((r) => r.purpose === "ownership")?.value ?? "";

beforeAll(async () => {
  await truncateAll(db);
  workspaceId = await seedWorkspace(db, "domains");
  const other = await seedClaimedSite();
  await seedDomain(other.siteId, "taken.no");
});
afterAll(() => close());

it.each<[string, string, string, ((siteId: string) => Promise<unknown>)?]>([
  ["uppercase", "WWW.Bakeri.NO", "www.bakeri.no"],
  ["a trailing dot", "www.konditori.no.", "www.konditori.no"],
  ["an international name", "www.blåbær.no", "www.xn--blbr-roah.no"],
  ["an IPv4 address", "192.0.2.10", "invalid_hostname:ip_address"],
  ["an IPv6 address", "[2001:db8::1]", "invalid_hostname:ip_address"],
  ["a single label", "bakeri", "invalid_hostname:single_label"],
  ["a wildcard", "*.bakeri.no", "invalid_hostname:wildcard"],
  ["a name under the sites domain", "bakeri.sites.test", "invalid_hostname:reserved"],
  ["the Studio's hostname", "studio.webforge.test", "invalid_hostname:reserved"],
  ["a name under the Studio's hostname", "api.studio.webforge.test", "invalid_hostname:reserved"],
  ["a sibling of the Studio's hostname", "www.webforge.test", "www.webforge.test"],
  ["a name under DOMAINS_RESERVED", "x.reserved.test", "invalid_hostname:reserved"],
  ["a name another site uses", "Taken.no", "conflict:hostname_taken"],
  [
    "an eleventh domain",
    "www.elleve.no",
    "conflict:domain_limit",
    async (siteId) => {
      for (let i = 0; i < 10; i++) await seedDomain(siteId, `d${i}.elleve.no`);
    },
  ],
])("adding %s (%s) answers %s", async (_name, input, expected, setup) => {
  const { siteId, owner } = await seedClaimedSite();
  await setup?.(siteId);
  const outcome = await addDomain(deps(), owner, siteId, { hostname: input }).then(
    (domain) => domain.hostname,
    codeOf,
  );
  expect(outcome).toBe(expected);
});

const admin = async () => userPrincipal(await seedPerson(), "admin@example.com", true);

it.each<
  [
    string,
    (s: Awaited<ReturnType<typeof seedClaimedSite>>) => Promise<Principal>,
    string,
    { claimed?: boolean; configured?: boolean }?,
  ]
>([
  ["an owner", async (s) => s.owner, "ok"],
  ["an editor", async (s) => s.editor, "forbidden:role"],
  ["a workspace:admin key", async () => keyPrincipal(workspaceId, ["workspace:admin"]), "ok"],
  [
    "a sites:write key",
    async () => keyPrincipal(workspaceId, ["sites:write"]),
    "forbidden:missing_scope",
  ],
  [
    "a workspace:admin key, unclaimed site",
    async () => keyPrincipal(workspaceId, ["workspace:admin"]),
    "forbidden:site_not_claimed",
    { claimed: false },
  ],
  ["a platform admin, unclaimed site", admin, "ok", { claimed: false }],
  [
    "an owner, without Cloudflare",
    async (s) => s.owner,
    "domains_not_configured",
    { configured: false },
  ],
])("adding a domain as %s: %s", async (_name, who, expected, options = {}) => {
  const site = await seedClaimedSite(options.claimed ?? true);
  const services =
    options.configured === false
      ? deps({
          domains: {
            reservedDomains: [],
            cloudflare: null,
            managedDns: null,
            resolveTxt: async () => [],
          },
        })
      : deps();
  const hostname = `www.site-${site.siteId.slice(0, 8)}.no`;
  expect(await outcomeOf(addDomain(services, await who(site), site.siteId, { hostname }))).toBe(
    expected,
  );
});

it.each<[string, (value: string) => string[][] | undefined, string]>([
  ["no ownership record", () => undefined, "pending"],
  ["an ownership record of another token", () => [["forge-verify=someoneelse"]], "pending"],
  ["the record with something around it", (value) => [[`x ${value}`]], "pending"],
  ["the ownership record", (value) => [["v=spf1 -all"], [value]], "active"],
  [
    "the ownership record in two strings",
    (value) => [[value.slice(0, 10), value.slice(10)]],
    "active",
  ],
])("a hostname Cloudflare reports active with %s is %s", async (_name, records, expected) => {
  const { siteId, owner } = await seedClaimedSite();
  const hostname = `www.hijack-${siteId.slice(0, 8)}.no`;
  const added = await addDomain(deps(), owner, siteId, { hostname });
  const published = records(ownershipValue(added));
  if (published) txt.set(`_forge-verify.${hostname}`, published);
  cloudflare.set(hostname, "active", "active");
  const refreshed = await refreshDomain(deps(), owner, siteId, added.id);
  expect(refreshed.status).toBe(expected);
  expect((await findSiteByHostname(db, hostname))?.site.id ?? null).toBe(
    expected === "active" ? siteId : null,
  );
});

it("refuses a hostname Cloudflare already has and keeps no row for it", async () => {
  const first = await seedClaimedSite();
  await addDomain(deps(), first.owner, first.siteId, { hostname: "www.on-zone.no" });
  await db.delete(domains).where(eq(domains.hostname, "www.on-zone.no"));
  const { siteId, owner } = await seedClaimedSite();
  expect(await outcomeOf(addDomain(deps(), owner, siteId, { hostname: "www.on-zone.no" }))).toBe(
    "conflict:hostname_on_zone",
  );
  expect(await db.select().from(domains).where(eq(domains.hostname, "www.on-zone.no"))).toEqual([]);
});

it("lets one of two concurrent adds of a hostname reach Cloudflare", async () => {
  const [a, b] = [await seedClaimedSite(), await seedClaimedSite()];
  const hostname = "www.samtidig.no";
  const creates = cloudflare.creates;
  const release = cloudflare.hold();
  const first = addDomain(deps(), a.owner, a.siteId, { hostname });
  while (cloudflare.creates === creates) await new Promise((resolve) => setTimeout(resolve, 5));
  const second = await outcomeOf(addDomain(deps(), b.owner, b.siteId, { hostname }));
  release();
  expect([await outcomeOf(first), second]).toEqual(["ok", "conflict:hostname_taken"]);
  expect(cloudflare.creates - creates).toBe(1);
});

it.each<[string, (value: string) => string[][] | undefined, string]>([
  ["the ownership record", (value) => [[value]], "pending"],
  ["no ownership record", () => undefined, "pending"],
])("a hostname Cloudflare reports pending with %s stays %s", async (_name, records, expected) => {
  const { siteId, owner } = await seedClaimedSite();
  const hostname = `www.pending-${siteId.slice(0, 8)}.no`;
  const added = await addDomain(deps(), owner, siteId, { hostname });
  const published = records(ownershipValue(added));
  if (published) txt.set(`_forge-verify.${hostname}`, published);
  expect((await refreshDomain(deps(), owner, siteId, added.id)).status).toBe(expected);
});

it.each<[string, string, string, string, string?]>([
  ["pending, certificate initializing", "pending", "initializing", "pending"],
  ["active, certificate pending", "active", "pending_validation", "pending"],
  ["active, certificate active", "active", "active", "active"],
  ["redeploying, certificate active", "active_redeploying", "active", "active"],
  ["moved", "moved", "active", "failed", "moved"],
  ["blocked", "blocked", "initializing", "failed", "blocked"],
  [
    "pending, certificate validation timed out",
    "pending",
    "validation_timed_out",
    "failed",
    "certificate_validation_timed_out",
  ],
])(
  "a custom hostname %s, ownership proven, is %s",
  (_name, status, sslStatus, expected, reason) => {
    const state = cloudflareState(
      { id: "cf", hostname: "www.bakeri.no", status, ssl: { status: sslStatus } },
      "customers.sites.test",
      { token: "t", verified: true },
    );
    expect(state.status).toBe(expected);
    expect(state.verification.failureReason).toBe(reason);
  },
);

it("lists the records to create while a hostname is pending", () => {
  const state = cloudflareState(
    {
      id: "cf",
      hostname: "www.bakeri.no",
      status: "pending",
      ssl: {
        status: "pending_validation",
        validation_records: [{ txt_name: "_acme-challenge.www.bakeri.no", txt_value: "c" }],
      },
    },
    "customers.sites.test",
    { token: "tok", verified: false },
  );
  expect(state.verification.records.map((r) => [r.type, r.name, r.value])).toEqual([
    ["CNAME", "www.bakeri.no", "customers.sites.test"],
    ["TXT", "_forge-verify.www.bakeri.no", "forge-verify=tok"],
    ["TXT", "_acme-challenge.www.bakeri.no", "c"],
  ]);
});

const DAY = 86_400_000;
const MINUTE = 60_000;

type PollRow = {
  from: "pending" | "active";
  pendingDays: number;
  checkedMinutesAgo: number;
  cloudflare: string;
  owned: boolean;
  /** The ownership record was found at an earlier check. */
  verifiedBefore?: boolean;
  /** The site was archived without its domains being released. */
  archived?: boolean;
};

it.each<[string, PollRow, string, string?]>([
  [
    "a new domain Cloudflare activated, owned",
    { from: "pending", pendingDays: 0, checkedMinutesAgo: 1, cloudflare: "active", owned: true },
    "active",
  ],
  [
    "a new domain Cloudflare activated, not owned",
    { from: "pending", pendingDays: 0, checkedMinutesAgo: 1, cloudflare: "active", owned: false },
    "pending",
  ],
  [
    "a domain pending for 15 days",
    {
      from: "pending",
      pendingDays: 15,
      checkedMinutesAgo: 120,
      cloudflare: "pending",
      owned: true,
    },
    "failed",
    "timed_out",
  ],
  [
    "a domain pending for 4 days whose ownership record was never found",
    { from: "pending", pendingDays: 4, checkedMinutesAgo: 1, cloudflare: "pending", owned: false },
    "failed",
    "ownership_not_verified",
  ],
  [
    "a domain pending for 4 days whose ownership record was found before",
    {
      from: "pending",
      pendingDays: 4,
      checkedMinutesAgo: 1,
      cloudflare: "pending",
      owned: false,
      verifiedBefore: true,
    },
    "pending",
  ],
  [
    "an owned domain Cloudflare activated, of a site archived without releasing it",
    {
      from: "pending",
      pendingDays: 0,
      checkedMinutesAgo: 1,
      cloudflare: "active",
      owned: true,
      archived: true,
    },
    "failed",
    "site_archived",
  ],
  [
    "a domain pending for 8 days, checked 10 minutes ago",
    { from: "pending", pendingDays: 8, checkedMinutesAgo: 10, cloudflare: "active", owned: true },
    "pending",
  ],
  [
    "an active domain checked a day ago whose ownership record is gone",
    { from: "active", pendingDays: 0, checkedMinutesAgo: 1441, cloudflare: "active", owned: false },
    "active",
  ],
  [
    "an active domain checked a day ago that Cloudflare reports moved",
    { from: "active", pendingDays: 0, checkedMinutesAgo: 1441, cloudflare: "moved", owned: true },
    "failed",
    "moved",
  ],
  [
    "an active domain checked an hour ago that Cloudflare reports moved",
    { from: "active", pendingDays: 0, checkedMinutesAgo: 60, cloudflare: "moved", owned: true },
    "active",
  ],
])("polling %s leaves it %s", async (_name, poll, expected, reason) => {
  const { siteId, owner } = await seedClaimedSite();
  const hostname = `poll-${siteId.slice(0, 8)}.no`;
  const added = await addDomain(deps(), owner, siteId, { hostname });
  const now = Date.now();
  const row = await rowOf(added.id);
  await db
    .update(domains)
    .set({
      status: poll.from,
      verification: {
        ...(row?.verification ?? {}),
        pendingSince: new Date(now - poll.pendingDays * DAY).toISOString(),
        checkedAt: new Date(now - poll.checkedMinutesAgo * MINUTE).toISOString(),
        ...(poll.verifiedBefore && { ownershipVerifiedAt: new Date(now - DAY).toISOString() }),
      },
    })
    .where(eq(domains.id, added.id));
  if (poll.archived) await db.update(sites).set({ status: "archived" }).where(eq(sites.id, siteId));
  if (poll.owned) txt.set(`_forge-verify.${hostname}`, [[ownershipValue(added)]]);
  cloudflare.set(
    hostname,
    poll.cloudflare,
    poll.cloudflare === "active" ? "active" : "pending_validation",
  );
  await refreshDomains(deps());
  const after = await rowOf(added.id);
  expect(after?.status).toBe(expected);
  if (reason) expect(after?.verification).toMatchObject({ failureReason: reason });
});

it.each<[string, { failAtTimeout: boolean; pollAgain?: boolean; failOnAdd?: boolean }, string]>([
  ["Cloudflare deletes its custom hostname at the timeout", { failAtTimeout: false }, "ok"],
  [
    "the deletion fails at the timeout and succeeds on the next poll",
    { failAtTimeout: true, pollAgain: true, failOnAdd: true },
    "ok",
  ],
  ["the deletion fails at the timeout and succeeds on the add", { failAtTimeout: true }, "ok"],
  [
    "the deletion fails at the timeout and on the add",
    { failAtTimeout: true, failOnAdd: true },
    "cloudflare_failed:error",
  ],
])(
  "an unverified domain's hostname, when %s, can be added by another site: %s",
  async (name, release, expected) => {
    const squatter = await seedClaimedSite();
    const hostname = `www.eier-${squatter.siteId.slice(0, 8)}.no`;
    const squatted = await addDomain(deps(), squatter.owner, squatter.siteId, { hostname });
    const row = await rowOf(squatted.id);
    await db
      .update(domains)
      .set({
        verification: {
          ...(row?.verification ?? {}),
          pendingSince: new Date(Date.now() - 4 * DAY).toISOString(),
        },
      })
      .where(eq(domains.id, squatted.id));
    const realOwner = await seedClaimedSite();
    try {
      cloudflare.failRemoves = release.failAtTimeout;
      await refreshDomains(deps());
      cloudflare.failRemoves = false;
      if (release.pollAgain) await refreshDomains(deps());
      cloudflare.failRemoves = release.failOnAdd === true;
      const outcome = await outcomeOf(
        addDomain(deps(), realOwner.owner, realOwner.siteId, { hostname }),
      );
      expect(outcome, name).toBe(expected);
    } finally {
      cloudflare.failRemoves = false;
    }
    const rows = await db.select().from(domains).where(eq(domains.hostname, hostname));
    expect(rows.map((r) => r.siteId)).toEqual([
      expected === "ok" ? realOwner.siteId : squatter.siteId,
    ]);
  },
);

it("keeps one primary domain per site, of active domains only", async () => {
  const { siteId, owner } = await seedClaimedSite();
  const first = await seedDomain(siteId, "first.no");
  const second = await seedDomain(siteId, "second.no");
  const pending = await seedDomain(siteId, "pending.no", { status: "pending" });
  const primaries = async () =>
    (await db.select().from(domains).where(eq(domains.siteId, siteId)))
      .filter((d) => d.isPrimary)
      .map((d) => d.hostname);

  expect(await outcomeOf(setPrimaryDomain(deps(), owner, siteId, pending.id))).toBe(
    "conflict:domain_not_active",
  );
  await setPrimaryDomain(deps(), owner, siteId, first.id);
  await setPrimaryDomain(deps(), owner, siteId, second.id);
  expect(await primaries()).toEqual(["second.no"]);
  await removeDomain(deps(), owner, siteId, second.id);
  expect(await primaries()).toEqual([]);
});

it("archiving a site releases its custom hostnames, and its owner can still remove the domains", async () => {
  const { siteId, owner } = await seedClaimedSite();
  const hostname = "www.arkiv.no";
  const added = await addDomain(deps(), owner, siteId, { hostname });
  txt.set(`_forge-verify.${hostname}`, [[ownershipValue(added)]]);
  cloudflare.set(hostname, "active", "active");
  await refreshDomain(deps(), owner, siteId, added.id);
  await setPrimaryDomain(deps(), owner, siteId, added.id);

  await archiveSite(deps(), owner, siteId);
  const archived = await rowOf(added.id);
  expect(cloudflare.has(hostname)).toBe(false);
  expect(archived).toMatchObject({
    status: "failed",
    isPrimary: false,
    cloudflareId: null,
    verification: expect.objectContaining({ failureReason: "site_archived" }),
  });
  await removeDomain(deps(), owner, siteId, added.id);
  expect(await rowOf(added.id)).toBeUndefined();
});

const pointedAtOrigin = (name: string) =>
  managedDns.put({ type: "CNAME", name, content: managedDns.target, proxied: true });

it.each<[string, "admin" | "owner", string, string, ((hostname: string) => unknown)?]>([
  ["a name without a record", "admin", "active", "www"],
  ["the apex, whose record points at the origin", "admin", "active", "", pointedAtOrigin],
  [
    "a name whose record leads elsewhere",
    "admin",
    "conflict:dns_record_exists",
    "shop",
    (name) => managedDns.put({ type: "A", name, content: "192.0.2.1", proxied: true }),
  ],
  ["a name", "owner", "forbidden:managed_zone_admin_only", "blog"],
  [
    "a name two labels below the zone",
    "admin",
    "invalid_hostname:not_covered_by_certificate",
    "a.b",
  ],
])(
  "adding %s of the forge's own zone as %s answers %s",
  async (_name, who, expected, label, setup) => {
    const site = await seedClaimedSite();
    const hostname = label ? `${label}.managed.test` : "managed.test";
    setup?.(hostname);
    const principal = who === "admin" ? await admin() : site.owner;
    const outcome = await addDomain(deps(), principal, site.siteId, { hostname }).then(
      (domain) => domain.status,
      codeOf,
    );
    expect(outcome).toBe(expected);
    const rows = await db.select().from(domains).where(eq(domains.hostname, hostname));
    expect(rows.map((r) => r.kind)).toEqual(expected === "active" ? ["zone"] : []);
    expect((await findSiteByHostname(db, hostname))?.site.id ?? null).toBe(
      expected === "active" ? site.siteId : null,
    );
    if (expected === "active") expect(managedDns.at(hostname)).toHaveLength(1);
  },
);

it.each<[string, string, string, { configured?: boolean; setup?: () => Promise<unknown> }?]>([
  ["a name under the sites domain", "www.sites.test", "external:active"],
  [
    "a name under the sites domain without Cloudflare",
    "shop.sites.test",
    "external:active",
    { configured: false },
  ],
  ["the sites domain itself", "sites.test", "external:active"],
  ["the preview host", "preview.sites.test", "invalid_hostname:reserved"],
  [
    "another site's address",
    "naboen.sites.test",
    "conflict:hostname_taken",
    { setup: () => seedSite(db, workspaceId, "naboen") },
  ],
])(
  "a platform admin adding %s (%s) answers %s",
  async (_name, hostname, expected, options = {}) => {
    const site = await seedClaimedSite();
    await options.setup?.();
    const services =
      options.configured === false
        ? deps({
            domains: {
              reservedDomains,
              cloudflare: null,
              managedDns: null,
              resolveTxt: async () => [],
            },
          })
        : deps();
    const principal = await admin();
    const outcome = await addDomain(services, principal, site.siteId, { hostname }).then(
      (domain) => `${domain.kind}:${domain.status}`,
      codeOf,
    );
    expect(outcome).toBe(expected);
    expect((await findSiteByHostname(db, hostname))?.site.id ?? null).toBe(
      expected === "external:active" ? site.siteId : null,
    );
    expect([cloudflare.has(hostname), managedDns.at(hostname)]).toEqual([false, []]);
    if (options.configured === false)
      expect((await listDomains(services, principal, site.siteId)).configured).toBe(true);
  },
);

it.each<[string, boolean]>([
  ["an owner", false],
  ["a platform admin", true],
])("with managed DNS alone, %s can add domains: %s", async (who, expected) => {
  const site = await seedClaimedSite();
  const services = deps({
    domains: { reservedDomains, cloudflare: null, managedDns, resolveTxt: async () => [] },
  });
  const principal = who === "an owner" ? site.owner : await admin();
  expect((await listDomains(services, principal, site.siteId)).configured).toBe(expected);
});

it("only a platform admin removes a managed domain, which deletes the record the forge created and keeps an adopted one", async () => {
  const { siteId, owner } = await seedClaimedSite();
  const platformAdmin = await admin();
  pointedAtOrigin("kept.managed.test");
  const adopted = await addDomain(deps(), platformAdmin, siteId, { hostname: "kept.managed.test" });
  const created = await addDomain(deps(), platformAdmin, siteId, { hostname: "made.managed.test" });
  expect(await outcomeOf(removeDomain(deps(), owner, siteId, created.id))).toBe(
    "forbidden:managed_zone_admin_only",
  );
  await removeDomain(deps(), platformAdmin, siteId, adopted.id);
  await removeDomain(deps(), platformAdmin, siteId, created.id);
  expect([managedDns.at("kept.managed.test"), managedDns.at("made.managed.test")]).toEqual([
    [expect.objectContaining({ content: managedDns.target })],
    [],
  ]);
});

it.each<[string, string, (record: DnsRecord) => unknown]>([
  ["is gone", "deleted", (record) => managedDns.removeRecord("zone-managed", record.id)],
  [
    "leads elsewhere",
    "moved",
    (record) => Object.assign(record, { type: "A", content: "192.0.2.1" }),
  ],
])("polling a managed domain whose record %s fails it as %s", async (_name, reason, change) => {
  const { siteId } = await seedClaimedSite();
  const hostname = `poll-${reason}.managed.test`;
  const added = await addDomain(deps(), await admin(), siteId, { hostname });
  const [record] = managedDns.at(hostname);
  if (!record) throw new Error("No record");
  await change(record);
  await refreshDomains(deps(), { force: true });
  expect(await rowOf(added.id)).toMatchObject({
    status: "failed",
    verification: expect.objectContaining({ failureReason: reason }),
  });
});
