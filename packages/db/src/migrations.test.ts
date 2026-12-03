import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SiteDocument } from "@forge/schema";
import { sql, TransactionRollbackError } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDb } from "./client";
import { migrationsFolder } from "./migrate";
import { siteMembers, sites, users, workspaces } from "./schema";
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

it("gives every member the one role they had as their roles", async () => {
  const [workspace] = await db
    .insert(workspaces)
    .values({ slug: "member-roles", name: "Member roles" })
    .returning({ id: workspaces.id });
  if (!workspace) throw new Error("No workspace");
  const [site] = await db
    .insert(sites)
    .values({
      workspaceId: workspace.id,
      slug: "member-roles",
      name: "Member roles",
      settings: {} as SiteDocument["site"],
      previewToken: "memberrl",
    })
    .returning({ id: sites.id });
  const people = await db
    .insert(users)
    .values(["owner", "editor"].map((name) => ({ googleSub: name, email: `${name}@example.com` })))
    .returning({ id: users.id, googleSub: users.googleSub });
  if (!site) throw new Error("No site");

  const [, , backfill] = statements("0009_member_roles.sql");
  let roles: { userId: string; roles: string[] }[] = [];
  // The members are written as the API before `roles` wrote them, then rolled back.
  await db
    .transaction(async (tx) => {
      await tx.execute(sql`alter table site_members drop constraint site_members_roles_check`);
      await tx.execute(sql`alter table site_members alter column roles drop not null`);
      for (const person of people)
        await tx.execute(
          sql`insert into site_members (site_id, user_id, role) values (${site.id}, ${person.id}, ${person.googleSub})`,
        );
      await tx.execute(sql.raw(backfill ?? ""));
      roles = await tx
        .select({ userId: siteMembers.userId, roles: siteMembers.roles })
        .from(siteMembers);
      tx.rollback();
    })
    .catch((error: unknown) => {
      if (!(error instanceof TransactionRollbackError)) throw error;
    });
  const byUser = new Map(roles.map((row) => [row.userId, row.roles]));
  expect(people.map((p) => byUser.get(p.id))).toEqual([["owner"], ["editor"]]);
});
