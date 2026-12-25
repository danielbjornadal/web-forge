import { auditLog, createDb, customers, eq, formSubmissions, siteMembers, users } from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  apiTestDatabaseUrl,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  userPrincipal,
} from "../../../test/support";
import type { Principal } from "../../auth/principal";
import { AppError } from "../../errors";
import { deleteSubmission, getSubmission, listSubmissions, updateSubmission } from "./inbox";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
const deps = { db };
const ids = { workspace: "", siteA: "", siteB: "", owner: "", editor: "", staff: "", ownerB: "" };

async function seedSubmission(siteId: string) {
  const [row] = await db
    .insert(formSubmissions)
    .values({
      siteId,
      pagePath: "/",
      sectionId: "contact",
      data: { name: "Kari", email: "Kari@example.no", message: "Hei" },
      ipHash: "0123456789abcdef0123456789abcdef",
      userAgent: "Mozilla/5.0 (test)",
      mailStatus: "sent",
    })
    .returning();
  if (!row) throw new Error("No submission");
  return row.id;
}

beforeAll(async () => {
  await truncateAll(db);
  ids.workspace = await seedWorkspace(db, "inbox");
  ids.siteA = (await seedSite(db, ids.workspace, "site-a")).siteId;
  ids.siteB = (await seedSite(db, ids.workspace, "site-b")).siteId;
  const people = await db
    .insert(users)
    .values(
      ["owner", "editor", "staff", "owner-b"].map((name) => ({
        provider: "test",
        subject: name,
        email: `${name}@example.com`,
      })),
    )
    .returning();
  const userId = (sub: string) => people.find((u) => u.subject === sub)?.id ?? "";
  ids.owner = userId("owner");
  ids.editor = userId("editor");
  ids.staff = userId("staff");
  ids.ownerB = userId("owner-b");
  await db.insert(siteMembers).values([
    { siteId: ids.siteA, userId: ids.owner, roles: ["owner"] },
    { siteId: ids.siteA, userId: ids.editor, roles: ["editor"] },
    { siteId: ids.siteA, userId: ids.staff, roles: ["staff"] },
    { siteId: ids.siteB, userId: ids.ownerB, roles: ["owner"] },
  ]);
});
afterAll(() => close());

const person = (id: "owner" | "editor" | "staff" | "ownerB", isPlatformAdmin = false) =>
  userPrincipal(ids[id], `${id}@example.com`, isPlatformAdmin);

it.each<{
  who: string;
  principal: () => Principal;
  site: "siteA" | "siteB";
  action: "read" | "write";
  expected: "allowed" | "forbidden" | "not_found";
}>([
  {
    who: "owner",
    principal: () => person("owner"),
    site: "siteA",
    action: "write",
    expected: "allowed",
  },
  {
    who: "editor",
    principal: () => person("editor"),
    site: "siteA",
    action: "write",
    expected: "allowed",
  },
  {
    who: "member of another site",
    principal: () => person("ownerB"),
    site: "siteA",
    action: "read",
    expected: "not_found",
  },
  {
    who: "member of another site, through their own site",
    principal: () => person("ownerB"),
    site: "siteB",
    action: "read",
    expected: "not_found",
  },
  {
    who: "content:read key",
    principal: () => keyPrincipal(ids.workspace, ["content:read"]),
    site: "siteA",
    action: "read",
    expected: "forbidden",
  },
  {
    who: "sites:read key",
    principal: () => keyPrincipal(ids.workspace, ["sites:read"]),
    site: "siteA",
    action: "read",
    expected: "forbidden",
  },
])(
  "$who: $action a submission of site A on $site is $expected",
  async ({ principal, site, action, expected }) => {
    const submissionId = await seedSubmission(ids.siteA);
    const attempt =
      action === "read"
        ? getSubmission(deps, principal(), ids[site], submissionId)
        : updateSubmission(deps, principal(), ids[site], submissionId, { status: "read" });
    const outcome = await attempt.then(
      () => "allowed",
      (error: unknown) => (error instanceof AppError ? error.code : error),
    );
    expect(outcome).toBe(expected);
  },
);

it.each([
  { who: "a member", principal: () => person("owner"), shown: false },
  { who: "a platform admin", principal: () => person("ownerB", true), shown: true },
])("shows where a submission came from to $who: $shown", async ({ principal, shown }) => {
  const submission = await getSubmission(
    deps,
    principal(),
    ids.siteA,
    await seedSubmission(ids.siteA),
  );
  expect("ipHash" in submission && "userAgent" in submission).toBe(shown);
});

it.each([
  { who: "staff", as: "staff", of: "siteA", shown: { name: "Kari Nordmann" } },
  { who: "an editor, who may not see customers", as: "editor", of: "siteA", shown: undefined },
  { who: "staff, when only another site has them", as: "staff", of: "siteB", shown: null },
] as const)("shows which customer wrote to $who: $shown", async ({ as, of, shown }) => {
  await db.delete(customers);
  await db
    .insert(customers)
    .values({ siteId: ids[of], name: "Kari Nordmann", email: "kari@example.no" });
  const submissionId = await seedSubmission(ids.siteA);
  const { customer } = await getSubmission(deps, person(as), ids.siteA, submissionId);
  if (shown) expect(customer).toMatchObject(shown);
  else expect(customer).toBe(shown);
});

it("marks a submission as spam and deletes it, auditing both with ids only", async () => {
  const submissionId = await seedSubmission(ids.siteA);
  const owner = person("owner");
  await updateSubmission(deps, owner, ids.siteA, submissionId, { status: "spam" });
  const spam = await listSubmissions(deps, owner, ids.siteA, { status: "spam" });
  expect(spam.items.map((item) => item.id)).toEqual([submissionId]);
  expect(spam.total).toBe(1);

  await deleteSubmission(deps, owner, ids.siteA, submissionId);
  await expect(getSubmission(deps, owner, ids.siteA, submissionId)).rejects.toMatchObject({
    code: "not_found",
  });
  const audit = await db.select().from(auditLog).where(eq(auditLog.siteId, ids.siteA));
  const entries = audit.filter((entry) => entry.details.submissionId === submissionId);
  expect(entries.map((entry) => [entry.action, entry.details])).toEqual([
    ["form_submission.update_status", { submissionId, from: "new", to: "spam" }],
    ["form_submission.delete", { submissionId }],
  ]);
});
