import { createDb, dataSources } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, expect, it } from "vitest";
import {
  apiTestDatabaseUrl,
  fakeTransport,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testDataFetcher,
  testServices,
} from "../../test/support";
import type { Scope } from "../auth/principal";
import { AppError } from "../errors";
import {
  createPreviewLink,
  getPreviewDocument,
  signPreviewToken,
  verifyPreviewToken,
} from "./preview";

const database = createDb(apiTestDatabaseUrl(), { max: 1 });
afterAll(() => database.close());

const secret = "a-preview-signing-secret-of-32-chars-or-more";
const siteId = "3f2b6c1e-8a4d-4f5e-9b7a-1c2d3e4f5a6b";
const now = new Date("2026-11-26T12:00:00Z");
const inAnHour = new Date("2026-11-26T13:00:00Z");

const valid = signPreviewToken(secret, siteId, inAnHour);
const [payload, signature] = valid.split(".") as [string, string];
const otherSite = Buffer.from(
  JSON.stringify({ s: "00000000-0000-4000-8000-000000000000", e: inAnHour.getTime() / 1000 }),
).toString("base64url");

it.each([
  { name: "a valid token", token: valid, at: now, expected: siteId },
  { name: "an expired token", token: valid, at: inAnHour, expected: "invalid_preview_token" },
  {
    name: "a payload swapped for another site",
    token: `${otherSite}.${signature}`,
    at: now,
    expected: "invalid_preview_token",
  },
  {
    name: "a token signed with another secret",
    token: signPreviewToken(`${secret}-other`, siteId, inAnHour),
    at: now,
    expected: "invalid_preview_token",
  },
  {
    name: "a signature with one character changed",
    token: `${payload}.${signature.slice(0, -1)}${signature.endsWith("A") ? "B" : "A"}`,
    at: now,
    expected: "invalid_preview_token",
  },
  {
    name: "a token without a signature",
    token: payload,
    at: now,
    expected: "invalid_preview_token",
  },
])("$name", ({ token, at, expected }) => {
  let outcome: string;
  try {
    outcome = verifyPreviewToken(secret, token, at).siteId;
  } catch (error) {
    outcome = error instanceof AppError ? error.code : String(error);
  }
  expect(outcome).toBe(expected);
});

it.each([
  { scopes: ["sites:read"] as Scope[], expected: "forbidden" },
  { scopes: ["sites:read", "sites:write"] as Scope[], expected: "created" },
])("a key with $scopes creating a preview link: $expected", async ({ scopes, expected }) => {
  await truncateAll(database.db);
  const workspaceId = await seedWorkspace(database.db, "preview");
  const { siteId } = await seedSite(database.db, workspaceId, "preview");
  const outcome = await createPreviewLink(
    testServices(database.db),
    keyPrincipal(workspaceId, scopes),
    siteId,
    {},
  ).then(
    () => "created",
    (error: unknown) => (error instanceof AppError ? error.code : error),
  );
  expect(outcome).toBe(expected);
});

it("answers a preview with the values of the data sources and not their addresses", async () => {
  await truncateAll(database.db);
  const workspaceId = await seedWorkspace(database.db, "preview");
  const { siteId } = await seedSite(database.db, workspaceId, "preview");
  await database.db.insert(dataSources).values(
    ["api", "internal"].map((host) => ({
      siteId,
      slug: host,
      name: host,
      url: `https://${host}.example/today?key=private`,
      refreshSeconds: 300,
    })),
  );
  const deps = testServices(database.db, {
    data: testDataFetcher(fakeTransport(() => ({ body: '{"available":671}' })).transport),
  });
  const { token } = await createPreviewLink(
    deps,
    keyPrincipal(workspaceId, ["sites:write"]),
    siteId,
    {},
  );
  const answer = await getPreviewDocument(deps, token);
  expect(answer.document.data?.api?.value).toEqual({ available: 671 });
  expect(answer.issues.map((issue) => issue.code)).toContain("data_source_unavailable");
  expect(JSON.stringify(answer)).not.toContain(".example");
});
