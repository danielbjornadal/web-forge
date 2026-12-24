import {
  bookings,
  createDb,
  customers,
  domains,
  eq,
  formSubmissions,
  heartbeats,
  type OutgoingEmail,
  outgoingEmails,
  sites,
  snapshots,
} from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { pino } from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  claimSite,
  fakeTransport,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testServices,
  userPrincipal,
} from "../../../test/support";
import type { Principal } from "../../auth/principal";
import { AppError } from "../../errors";
import { getAttention, listAttention, mailWorks } from "./attention";
import { checkDomainHealth } from "./domain-health";
import { queueAttentionReport } from "./report";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
/** 22.12.2026 at 08:00 in Norway. */
const morning = new Date("2026-12-22T07:00:00Z");
let now = morning;
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
const deps = testServices(db, { clock: { now: () => now } });
let workspaceId = "";
const ids = { live: "", hidden: "" };

async function publishedSite(slug: string): Promise<string> {
  const { siteId } = await seedSite(db, workspaceId, slug);
  const [snapshot] = await db
    .insert(snapshots)
    .values({ siteId, number: 1, document: {} as never, createdBy: "test" })
    .returning();
  await db
    .update(sites)
    .set({ publishedSnapshotId: snapshot?.id ?? null })
    .where(eq(sites.id, siteId));
  return siteId;
}

beforeAll(async () => {
  await truncateAll(db);
  workspaceId = await seedWorkspace(db, "attention");
  ids.live = await publishedSite("live");
  await claimSite(db, ids.live);
  ids.hidden = await publishedSite("hidden");
});
beforeEach(async () => {
  now = morning;
  for (const table of [outgoingEmails, domains, formSubmissions, customers]) await db.delete(table);
});
afterAll(() => close());

const domain = (siteId: string, hostname: string, extra = {}) =>
  db
    .insert(domains)
    .values({ siteId, hostname, kind: "custom" as const, status: "active" as const, ...extra });

async function request(waitedHours: number, startsInHours: number) {
  const [customer] = await db
    .insert(customers)
    .values({ siteId: ids.live, name: "Kari" })
    .returning();
  const startsAt = hoursAgo(-startsInHours);
  const [row] = await db
    .insert(bookings)
    .values({
      siteId: ids.live,
      customerId: customer?.id ?? "",
      serviceName: "Besøk",
      employeeName: "Nissen",
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3_600_000),
      busyUntil: new Date(startsAt.getTime() + 3_600_000),
      status: "requested",
      source: "website",
      createdBy: "test",
      createdAt: hoursAgo(waitedHours),
    })
    .returning();
  return row?.id ?? "";
}

const email = (values: Partial<OutgoingEmail>) =>
  db.insert(outgoingEmails).values({
    siteId: ids.live,
    audience: "customer",
    message:
      (values.status ?? "pending") === "pending"
        ? { to: "a@example.com", subject: "", text: "", html: "" }
        : null,
    createdAt: hoursAgo(1),
    ...values,
  });

const site = (id: string, name: string) => ({ id, name });

describe("what needs attention", () => {
  it("lists domains hidden from search engines and domains that keep failing", async () => {
    await domain(ids.hidden, "www.hidden.no");
    await domain(ids.hidden, "pending.hidden.no", { status: "pending" });
    await domain(ids.live, "www.live.no");
    const failing = { unreachableReason: "http_522", unreachableSince: hoursAgo(1) };
    await domain(ids.live, "down.live.no", failing);
    await domain(ids.live, "blip.live.no", { ...failing, unreachableSince: hoursAgo(0.1) });

    expect(await listAttention(db, now)).toEqual([
      {
        kind: "unreachable",
        site: site(ids.live, "live"),
        hostname: "down.live.no",
        reason: "http_522",
        since: hoursAgo(1).toISOString(),
      },
      { kind: "hidden", site: site(ids.hidden, "hidden"), hostname: "www.hidden.no" },
    ]);
  });

  it("lists a job that has not succeeded within its own time", async () => {
    await db.insert(heartbeats).values([
      { name: "late", lastAt: hoursAgo(3), maxAgeMinutes: 120 },
      { name: "in time", lastAt: hoursAgo(1), maxAgeMinutes: 120 },
    ]);
    expect(await listAttention(db, now)).toEqual([
      { kind: "job", site: null, name: "late", since: hoursAgo(3).toISOString() },
    ]);
    await db.delete(heartbeats);
  });

  it("counts e-mail that has not gone out until nobody misses it", async () => {
    const seed = async (status: "new" | "read") => {
      const [row] = await db
        .insert(formSubmissions)
        .values({ siteId: ids.live, pagePath: "/", sectionId: "contact", data: {}, status })
        .returning();
      return row?.id ?? null;
    };
    await email({ status: "failed", lastError: "ECONNECTION", submissionId: await seed("new") });
    await email({ status: "failed", lastError: "ECONNECTION", submissionId: await seed("read") });
    await email({ status: "failed", lastError: "expired", bookingId: await request(0, -1) });
    await email({ status: "failed", lastError: "ECONNECTION", createdAt: hoursAgo(8 * 24) });
    await email({ lastError: "ECONNECTION" });
    await email({ createdAt: hoursAgo(0.1) });
    await email({ status: "sent" });

    expect(await listAttention(db, now)).toEqual([
      expect.objectContaining({ kind: "mail", failed: 1, retrying: 1 }),
    ]);
  });

  it.each([
    { waited: 25, startsIn: 200, listed: true },
    { waited: 3, startsIn: 200, listed: false },
    { waited: 3, startsIn: 20, listed: true },
    { waited: 1, startsIn: 20, listed: false },
    { waited: 25, startsIn: -1, listed: false },
  ])(
    "a request that waited $waited h for a booking in $startsIn h: $listed",
    async ({ waited, startsIn, listed }) => {
      await request(waited, startsIn);
      const kinds = (await listAttention(db, now)).map((item) => item.kind);
      expect(kinds).toEqual(listed ? ["requests"] : []);
    },
  );

  it.each([
    { who: "a platform admin", by: () => userPrincipal(crypto.randomUUID(), "a@x.no", true) },
    {
      who: "another person",
      by: () => userPrincipal(crypto.randomUUID(), "b@x.no"),
      refused: "platform_admin_only",
    },
    { who: "a key with every scope", by: () => keyPrincipal(workspaceId, allScopes) },
    {
      who: "a key without workspace:admin",
      by: () =>
        keyPrincipal(
          workspaceId,
          allScopes.filter((scope) => scope !== "workspace:admin"),
        ),
      refused: "missing_scope",
    },
  ])("is for platform admins and workspace:admin keys: $who", async ({ by, refused }) => {
    const reason = await getAttention(deps, by()).then(
      () => undefined,
      (error: unknown) =>
        error instanceof AppError ? (error.details as { reason: string }).reason : error,
    );
    expect(reason).toBe(refused);
  });

  it("shows a key what concerns the sites it reaches and nothing else", async () => {
    await domain(ids.hidden, "www.hidden.no");
    await request(25, 200);
    await email({ lastError: "ECONNECTION" });
    await email({ lastError: "ECONNECTION", siteId: null, audience: "operator" });
    await db.insert(heartbeats).values({ name: "late", lastAt: hoursAgo(3), maxAgeMinutes: 120 });
    const seen = async (principal: Principal) =>
      (await getAttention(deps, principal)).items.map((item) => `${item.kind} ${item.site?.name}`);

    expect(await seen(keyPrincipal(workspaceId, allScopes))).toEqual([
      "hidden hidden",
      "mail live",
      "requests live",
    ]);
    expect(await seen(keyPrincipal(workspaceId, allScopes, ids.hidden))).toEqual(["hidden hidden"]);
    expect(await seen(keyPrincipal(await seedWorkspace(db, "other"), allScopes))).toEqual([]);
    await db.delete(heartbeats);
  });
});

it.each<{
  name: string;
  answer: (url: URL) => { status?: number; body: string };
  reason: string | null;
}>([
  {
    name: "the site itself",
    answer: (url) => ({ body: `User-agent: *\nSitemap: https://${url.hostname}/sitemap.xml\n` }),
    reason: null,
  },
  { name: "a parking page", answer: () => ({ body: "<h1>For sale</h1>" }), reason: "other_site" },
  {
    name: "another site of the forge",
    answer: () => ({ body: "Sitemap: https://www.other.no/sitemap.xml" }),
    reason: "other_site",
  },
  { name: "an error", answer: () => ({ status: 522, body: "" }), reason: "http_522" },
  {
    name: "nothing",
    answer: () => {
      throw new Error("ECONNREFUSED");
    },
    reason: "no_answer",
  },
])("a domain that shows $name is stored as $reason", async ({ answer, reason }) => {
  await domain(ids.live, "www.live.no");
  await domain(ids.hidden, "www.hidden.no");
  const { transport, requested } = fakeTransport(answer);
  const health = {
    db,
    clock: { now: () => now },
    logger: pino({ level: "silent" }),
    transport,
    allowPrivate: false,
  };
  const first = now;
  await checkDomainHealth(health);
  now = new Date(first.getTime() + 600_000);
  await checkDomainHealth(health);

  expect(new Set(requested)).toEqual(new Set(["https://www.live.no/robots.txt"]));
  const [row] = await db.select().from(domains).where(eq(domains.hostname, "www.live.no"));
  expect(row).toMatchObject({
    unreachableReason: reason,
    unreachableSince: reason ? first : null,
  });
});

it("reports once a day, from seven in the morning, and only when something is wrong", async () => {
  const report = { ...deps, recipients: ["a@example.com"] };
  const queued = async () => (await db.select().from(outgoingEmails)).length;
  await queueAttentionReport(report);
  expect(await queued()).toBe(0);

  await domain(ids.hidden, "www.hidden.no");
  now = new Date("2026-12-22T05:30:00Z");
  await queueAttentionReport(report);
  expect(await queued()).toBe(0);
  now = morning;
  await queueAttentionReport(report);
  await queueAttentionReport(report);
  expect(await queued()).toBe(1);
  now = new Date(morning.getTime() + 86_400_000);
  await queueAttentionReport(report);
  expect(await queued()).toBe(2);
});

it.each<{ name: string; rows: Partial<OutgoingEmail>[]; works: boolean }>([
  { name: "nothing has waited long", rows: [{ createdAt: morning }], works: true },
  { name: "the mail server is down", rows: [{ lastError: "ECONNECTION" }], works: false },
  { name: "nothing sends the e-mail", rows: [{}], works: false },
  { name: "one recipient is refused", rows: [{ lastError: "EENVELOPE 450 RCPT" }], works: true },
  { name: "one message is refused", rows: [{ lastError: "EMESSAGE 451 DATA" }], works: true },
  {
    name: "other e-mail went out after the failure",
    rows: [
      { lastError: "ETIMEDOUT", updatedAt: new Date(morning.getTime() - 600_000) },
      { status: "sent", sentAt: new Date(morning.getTime() - 300_000) },
    ],
    works: true,
  },
  {
    name: "other e-mail went out before the failure only",
    rows: [
      { lastError: "ETIMEDOUT", updatedAt: new Date(morning.getTime() - 300_000) },
      { status: "sent", sentAt: new Date(morning.getTime() - 600_000) },
    ],
    works: false,
  },
])("e-mail works is $works when $name", async ({ rows, works }) => {
  for (const row of rows) await email({ updatedAt: hoursAgo(1), ...row });
  expect(await mailWorks(db, new Date(morning.getTime() + 60_000))).toBe(works);
});
