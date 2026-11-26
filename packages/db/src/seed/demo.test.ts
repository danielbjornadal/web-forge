import { count, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createDb } from "../client";
import { pages, sites, workspaces } from "../schema";
import { testDatabaseUrl, truncateAll } from "../testing";
import { seedDemo } from "./demo";

const { db, close } = createDb(testDatabaseUrl(), { max: 2 });

beforeAll(() => truncateAll(db));
afterAll(() => close());

it("seeds the demo site once, however often it runs", async () => {
  const first = await seedDemo(db);
  const second = await seedDemo(db);

  expect(second).toEqual(first);
  const [workspaceCount] = await db.select({ n: count() }).from(workspaces);
  const [siteCount] = await db.select({ n: count() }).from(sites);
  const [pageCount] = await db
    .select({ n: count() })
    .from(pages)
    .where(eq(pages.siteId, first.siteId));
  expect([workspaceCount?.n, siteCount?.n, pageCount?.n]).toEqual([1, 1, 2]);
});
