import { createDb, formSubmissions } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import { apiTestDatabaseUrl, seedSite, seedWorkspace } from "../../../test/support";
import { purgeFormSubmissions } from "./retention";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });

beforeAll(() => truncateAll(db));
afterAll(() => close());

it("deletes the submissions older than the retention period and keeps the newer ones", async () => {
  const { siteId } = await seedSite(db, await seedWorkspace(db, "retention"), "retention");
  const now = new Date("2026-11-26T12:00:00Z");
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const submission = (createdAt: Date) => ({
    siteId,
    pagePath: "/",
    sectionId: "contact",
    data: {},
    createdAt,
  });
  await db
    .insert(formSubmissions)
    .values([submission(daysAgo(181)), submission(daysAgo(179)), submission(daysAgo(1))]);

  const result = await purgeFormSubmissions(db, {
    retentionDays: 180,
    now,
    actor: { kind: "system", name: "test" },
  });

  expect(result).toEqual({ deleted: 1, skipped: false });
  const kept = await db.select({ createdAt: formSubmissions.createdAt }).from(formSubmissions);
  expect(kept.map((row) => row.createdAt).sort((a, b) => a.getTime() - b.getTime())).toEqual([
    daysAgo(179),
    daysAgo(1),
  ]);
});
