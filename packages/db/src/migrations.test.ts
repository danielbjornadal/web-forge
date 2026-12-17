import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SiteDocument } from "@forge/schema";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDb } from "./client";
import { migrationsFolder } from "./migrate";
import { sites, users, workspaces } from "./schema";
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
