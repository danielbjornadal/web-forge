import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SiteDocument } from "@forge/schema";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDb } from "./client";
import { migrationsFolder } from "./migrate";
import { domains, sites, users, workspaces } from "./schema";
import { testDatabaseUrl, truncateAll } from "./testing";

const { db, close } = createDb(testDatabaseUrl(), { max: 2 });

beforeAll(() => truncateAll(db));
afterAll(() => close());

/** The statements of a migration file, as drizzle-kit separates them. */
const statements = (file: string) =>
  readFileSync(join(migrationsFolder, file), "utf8").split("--> statement-breakpoint");

it("gives every site its own new 8-character preview token", async () => {
  const [workspace] = await db
    .insert(workspaces)
    .values({ slug: "migrations", name: "Migrations" })
    .returning({ id: workspaces.id });
  if (!workspace) throw new Error("No workspace");
  const oldTokens = ["a", "b", "c"].map((letter) => letter.repeat(32));
  await db.insert(sites).values(
    oldTokens.map((previewToken, i) => ({
      workspaceId: workspace.id,
      slug: `site-${i}`,
      name: `Site ${i}`,
      settings: {} as SiteDocument["site"],
      previewToken,
    })),
  );

  const [, backfill] = statements("0007_short_preview_tokens.sql");
  await db.execute(sql.raw(backfill ?? ""));

  const tokens = (await db.select({ previewToken: sites.previewToken }).from(sites)).map(
    (row) => row.previewToken,
  );
  expect(tokens).toEqual(tokens.map(() => expect.stringMatching(/^[a-z2-7]{8}$/)));
  expect(new Set(tokens).size).toBe(tokens.length);
  for (const old of oldTokens) expect(tokens).not.toContain(old.slice(0, 8));
});

it("moves the development login's users to the provider dev and keeps Google's", async () => {
  await db.insert(users).values([
    { provider: "google", subject: "dev:dev@example.com", email: "dev@example.com" },
    { provider: "google", subject: "1234567890", email: "person@example.com" },
  ]);

  const [, , backfill] = statements("0016_user_identity_provider.sql");
  await db.execute(sql.raw(backfill ?? ""));

  const rows = await db
    .select({ provider: users.provider, subject: users.subject, email: users.email })
    .from(users)
    .orderBy(users.email);
  expect(rows).toEqual([
    { provider: "dev", subject: "dev@example.com", email: "dev@example.com" },
    { provider: "google", subject: "1234567890", email: "person@example.com" },
  ]);
});

it("turns zone domains into custom ones and drops the certificate records", async () => {
  const [workspace] = await db
    .insert(workspaces)
    .values({ slug: "domain-kinds", name: "Domain kinds" })
    .returning({ id: workspaces.id });
  if (!workspace) throw new Error("No workspace");
  const [site] = await db
    .insert(sites)
    .values({
      workspaceId: workspace.id,
      slug: "domain-kinds",
      name: "Domain kinds",
      settings: {} as SiteDocument["site"],
      previewToken: "domainks",
    })
    .returning({ id: sites.id });
  if (!site) throw new Error("No site");
  const [dropCheck, kinds, records, , addCheck] = statements("0018_domains_without_cloudflare.sql");
  const routing = { type: "CNAME", name: "www.a.no", value: "t.example.com", purpose: "routing" };
  const certificate = { type: "TXT", name: "_acme.www.a.no", value: "x", purpose: "certificate" };
  await db.execute(sql.raw(dropCheck ?? ""));
  await db.execute(sql`
    insert into domains (site_id, hostname, kind, status, verification) values
      (${site.id}, 'zone.a.no', 'zone', 'active', ${JSON.stringify({ records: [] })}::jsonb),
      (${site.id}, 'www.a.no', 'custom', 'pending', ${JSON.stringify({ records: [routing, certificate], token: "t" })}::jsonb)`);

  await db.execute(sql.raw(kinds ?? ""));
  await db.execute(sql.raw(records ?? ""));
  await db.execute(sql.raw(addCheck ?? ""));

  const rows = await db
    .select({ hostname: domains.hostname, kind: domains.kind, verification: domains.verification })
    .from(domains)
    .orderBy(domains.hostname);
  expect(rows).toEqual([
    { hostname: "www.a.no", kind: "custom", verification: { records: [routing], token: "t" } },
    { hostname: "zone.a.no", kind: "custom", verification: { records: [] } },
  ]);
});

it("makes the claimed sites live since they were claimed, archived ones included", async () => {
  const [workspace] = await db
    .insert(workspaces)
    .values({ slug: "live-sites", name: "Live sites" })
    .returning({ id: workspaces.id });
  if (!workspace) throw new Error("No workspace");
  const claimedAt = new Date("2026-12-01T10:00:00Z");
  await db.insert(sites).values(
    (
      [
        ["live-claimed", "claimed", claimedAt],
        ["live-archived", "archived", claimedAt],
        ["live-archived-draft", "archived", null],
        ["live-draft", "draft", null],
      ] as const
    ).map(([slug, status, claimed]) => ({
      workspaceId: workspace.id,
      slug,
      name: slug,
      settings: {} as SiteDocument["site"],
      previewToken: slug,
      status,
      claimedAt: claimed,
    })),
  );

  const [, backfill] = statements("0021_live_sites.sql");
  await db.execute(sql.raw(backfill ?? ""));

  const rows = await db
    .select({ slug: sites.slug, liveAt: sites.liveAt })
    .from(sites)
    .where(eq(sites.workspaceId, workspace.id));
  expect(Object.fromEntries(rows.map((row) => [row.slug, row.liveAt]))).toEqual({
    "live-claimed": claimedAt,
    "live-archived": claimedAt,
    "live-archived-draft": null,
    "live-draft": null,
  });
});

it("lists the migrations by rising time, since one older than the last applied is skipped", () => {
  const journal = JSON.parse(
    readFileSync(join(migrationsFolder, "meta/_journal.json"), "utf8"),
  ) as { entries: { tag: string; when: number }[] };
  const skipped = journal.entries.filter(
    ({ when }, i) => when <= Math.max(0, ...journal.entries.slice(0, i).map((e) => e.when)),
  );
  expect(skipped.map((entry) => entry.tag)).toEqual([]);
});
