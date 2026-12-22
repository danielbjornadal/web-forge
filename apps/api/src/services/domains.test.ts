import { createDb, type Domain, domains, eq, siteMembers, sites, users } from "@forge/db";
import { findSiteByHostname } from "@forge/db/renderer";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  apiTestDatabaseUrl,
  claimSite,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testApiConfig,
  testServices,
  userPrincipal,
} from "../../test/support";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import type { ServiceDeps } from "./deps";
import {
  addDomain,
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

/** TXT records by name, as the fake resolver answers them. */
const txt = new Map<string, string[][]>();

const { reservedDomains } = testApiConfig({
  SITES_BASE_URL: "https://sites.test",
  STUDIO_URL: "https://studio.webforge.test",
  PREVIEW_BASE_URL: "https://preview.sites.test",
  DOMAINS_RESERVED: "reserved.test",
}).domains;

const deps = (overrides: Partial<ServiceDeps["domains"]> = {}) =>
  testServices(db, {
    domains: {
      reservedDomains,
      dnsTarget: "edge.webforge.test",
      resolveTxt: async (name) => {
        const records = txt.get(name);
        if (!records) throw Object.assign(new Error("No data"), { code: "ENODATA" });
        return records;
      },
      ...overrides,
    },
  });

const codeOf = (error: unknown) =>
  error instanceof AppError
    ? `${error.code}${(error.details as { reason?: string } | undefined)?.reason ? `:${(error.details as { reason: string }).reason}` : ""}`
    : error;

const outcomeOf = (promise: Promise<unknown>) => promise.then(() => "ok", codeOf);

async function seedPerson(): Promise<string> {
  const email = `person-${++userCount}@example.com`;
  const [user] = await db
    .insert(users)
    .values({ provider: "test", subject: email, email })
    .returning();
  if (!user) throw new Error("No user");
  return user.id;
}

/** A site with an owner and an editor, claimed unless `claimed` is false. */
async function seedClaimedSite(claimed = true) {
  const { siteId } = await seedSite(db, workspaceId, `domains-${++siteCount}`);
  if (claimed) await claimSite(db, siteId);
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
    { claimed?: boolean }?,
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
    "ok",
    { claimed: false },
  ],
  [
    "an owner, unclaimed site",
    async (s) => s.owner,
    "forbidden:site_not_claimed",
    { claimed: false },
  ],
  ["a platform admin, unclaimed site", admin, "ok", { claimed: false }],
])("adding a domain as %s: %s", async (_name, who, expected, options = {}) => {
  const site = await seedClaimedSite(options.claimed ?? true);
  const hostname = `www.site-${site.siteId.slice(0, 8)}.no`;
  expect(await outcomeOf(addDomain(deps(), await who(site), site.siteId, { hostname }))).toBe(
    expected,
  );
});

it.each<[string, string | null, string[][]]>([
  [
    "with a DNS target",
    "edge.webforge.test",
    [
      ["CNAME", "www.bakeri.no", "edge.webforge.test"],
      ["TXT", "_forge-verify.www.bakeri.no", "forge-verify=<token>"],
    ],
  ],
  ["without a DNS target", null, [["TXT", "_forge-verify.www.bakeri.no", "forge-verify=<token>"]]],
])("a new custom domain %s lists its records to create", async (_name, dnsTarget, expected) => {
  const { siteId, owner } = await seedClaimedSite();
  const hostname = "www.bakeri.no";
  await db.delete(domains).where(eq(domains.hostname, hostname));
  const added = await addDomain(deps({ dnsTarget }), owner, siteId, { hostname });
  expect(added.status).toBe("pending");
  expect(added.records.map((r) => [r.type, r.name, r.value.replace(/=.*/, "=<token>")])).toEqual(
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
])("a custom domain checked with %s is %s", async (_name, records, expected) => {
  const { siteId, owner } = await seedClaimedSite();
  const hostname = `www.eier-${siteId.slice(0, 8)}.no`;
  const added = await addDomain(deps(), owner, siteId, { hostname });
  const published = records(ownershipValue(added));
  if (published) txt.set(`_forge-verify.${hostname}`, published);
  const refreshed = await refreshDomain(deps(), owner, siteId, added.id);
  expect(refreshed.status).toBe(expected);
  expect((await findSiteByHostname(db, hostname))?.site.id ?? null).toBe(
    expected === "active" ? siteId : null,
  );
});

const DAY = 86_400_000;

type PollRow = {
  from: "pending" | "active";
  pendingDays: number;
  owned: boolean;
  /** The site was archived without its domains being marked. */
  archived?: boolean;
};

it.each<[string, PollRow, string, string?]>([
  [
    "a new domain with its ownership record",
    { from: "pending", pendingDays: 0, owned: true },
    "active",
  ],
  ["a new domain without it", { from: "pending", pendingDays: 0, owned: false }, "pending"],
  [
    "a domain pending for 4 days without its ownership record",
    { from: "pending", pendingDays: 4, owned: false },
    "failed",
    "ownership_not_verified",
  ],
  [
    "an active domain whose ownership record is gone",
    { from: "active", pendingDays: 0, owned: false },
    "active",
  ],
  [
    "an owned domain of a site archived without marking it",
    { from: "pending", pendingDays: 0, owned: true, archived: true },
    "failed",
    "site_archived",
  ],
])("polling %s leaves it %s", async (_name, poll, expected, reason) => {
  const { siteId, owner } = await seedClaimedSite();
  const hostname = `poll-${siteId.slice(0, 8)}.no`;
  const added = await addDomain(deps(), owner, siteId, { hostname });
  const row = await rowOf(added.id);
  await db
    .update(domains)
    .set({
      status: poll.from,
      verification: {
        ...(row?.verification ?? {}),
        pendingSince: new Date(Date.now() - poll.pendingDays * DAY).toISOString(),
      },
    })
    .where(eq(domains.id, added.id));
  if (poll.archived) await db.update(sites).set({ status: "archived" }).where(eq(sites.id, siteId));
  if (poll.owned) txt.set(`_forge-verify.${hostname}`, [[ownershipValue(added)]]);
  await refreshDomains(deps());
  const after = await rowOf(added.id);
  expect(after?.status).toBe(expected);
  if (reason) expect(after?.verification).toMatchObject({ failureReason: reason });
});

it("gives a hostname to the site that proves it, over a site that keeps waiting for it", async () => {
  const squatter = await seedClaimedSite();
  const realOwner = await seedClaimedSite();
  const hostname = `www.bestridt-${squatter.siteId.slice(0, 8)}.no`;
  const squatted = await addDomain(deps(), squatter.owner, squatter.siteId, { hostname });
  const added = await addDomain(deps(), realOwner.owner, realOwner.siteId, { hostname });
  txt.set(`_forge-verify.${hostname}`, [[ownershipValue(added)]]);

  await refreshDomains(deps());

  expect((await findSiteByHostname(db, hostname))?.site.id).toBe(realOwner.siteId);
  expect(await rowOf(squatted.id)).toMatchObject({
    status: "failed",
    verification: { failureReason: "hostname_taken" },
  });
  await removeDomain(deps(), squatter.owner, squatter.siteId, squatted.id);
  expect(await outcomeOf(addDomain(deps(), squatter.owner, squatter.siteId, { hostname }))).toBe(
    "conflict:hostname_taken",
  );
});

it("an unverified domain stays failed when checked again, and is replaced when added again", async () => {
  const squatter = await seedClaimedSite();
  const hostname = `www.frigitt-${squatter.siteId.slice(0, 8)}.no`;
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
  await refreshDomains(deps());
  txt.set(`_forge-verify.${hostname}`, [[ownershipValue(squatted)]]);
  const checked = await refreshDomain(deps(), squatter.owner, squatter.siteId, squatted.id);
  expect(checked).toMatchObject({ status: "failed", failureReason: "ownership_not_verified" });

  const again = await addDomain(deps(), squatter.owner, squatter.siteId, { hostname });
  const rows = await db.select().from(domains).where(eq(domains.hostname, hostname));
  expect(rows.map((r) => r.id)).toEqual([again.id]);
  expect(ownershipValue(again)).not.toBe(ownershipValue(squatted));
});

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

it("archiving a site disconnects its domains, and its owner can still remove them", async () => {
  const { siteId, owner } = await seedClaimedSite();
  const hostname = "www.arkiv.no";
  const added = await addDomain(deps(), owner, siteId, { hostname });
  txt.set(`_forge-verify.${hostname}`, [[ownershipValue(added)]]);
  await refreshDomain(deps(), owner, siteId, added.id);
  await setPrimaryDomain(deps(), owner, siteId, added.id);

  await archiveSite(deps(), owner, siteId);
  expect(await rowOf(added.id)).toMatchObject({
    status: "failed",
    isPrimary: false,
    verification: expect.objectContaining({ failureReason: "site_archived" }),
  });
  expect(await findSiteByHostname(db, hostname)).toBeNull();
  await removeDomain(deps(), owner, siteId, added.id);
  expect(await rowOf(added.id)).toBeUndefined();
});

it.each<[string, string, string, { setup?: () => Promise<unknown> }?]>([
  ["a name under the sites domain", "www.sites.test", "external:active"],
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
    const outcome = await addDomain(deps(), await admin(), site.siteId, { hostname }).then(
      (domain) => `${domain.kind}:${domain.status}`,
      codeOf,
    );
    expect(outcome).toBe(expected);
    expect((await findSiteByHostname(db, hostname))?.site.id ?? null).toBe(
      expected === "external:active" ? site.siteId : null,
    );
  },
);
