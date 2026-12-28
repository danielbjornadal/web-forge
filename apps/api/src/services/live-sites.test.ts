import {
  auditLog,
  bookingSettings,
  createDb,
  eq,
  formSubmissions,
  pages,
  type Site,
  siteMembers,
  sites,
  users,
} from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testMail,
  testPlans,
  testServices,
  userPrincipal,
} from "../../test/support";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import { publicBookingInfo } from "./bookings/public";
import { receiveSubmission } from "./forms/submissions";
import { publishSite } from "./publish";
import { getSite, setSiteLive } from "./sites";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 2 });
const mail = testMail(db);
const deps = testServices(db, { plans: testPlans });
const ipSalt = "test-ip-salt-0123456789abcdef0123456789";
let principal: Principal;
let owner: Principal;
let siteId = "";
let snapshotId = "";

const outcomeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "done",
    (error: unknown) =>
      error instanceof AppError
        ? `${error.code}:${(error.details as { reason?: string } | undefined)?.reason}`
        : error,
  );

beforeAll(async () => {
  await truncateAll(db);
  const workspaceId = await seedWorkspace(db, "live-sites");
  principal = keyPrincipal(workspaceId, allScopes);
  const seeded = await seedSite(db, workspaceId, "salong");
  siteId = seeded.siteId;
  await db
    .update(pages)
    .set({
      doc: {
        sections: [
          { id: "contact", type: "contact", props: { recipient: "post@salong.no" } },
          { id: "booking", type: "booking", props: {} },
        ],
      },
    })
    .where(eq(pages.id, seeded.homeId));
  snapshotId = (await publishSite(deps, principal, siteId)).id;
  await db.insert(bookingSettings).values({ siteId, enabled: true });
  const email = "owner@example.com";
  const [person] = await db
    .insert(users)
    .values({ provider: "test", subject: email, email })
    .returning();
  if (!person) throw new Error("No user");
  await db.insert(siteMembers).values({ siteId, userId: person.id, roles: ["owner"] });
  owner = userPrincipal(person.id, email);
});
afterAll(() => close());

const since = new Date("2026-12-01T10:00:00Z");

const info = () => publicBookingInfo(deps, { siteId, snapshotId, sectionId: "booking" });
const submit = () =>
  receiveSubmission(
    { ...deps, forms: { ipSalt, rateLimits: { perIp: 5, perSite: 5 } }, captcha: null },
    {
      siteId,
      snapshotId,
      sectionId: "contact",
      pagePath: "/",
      fields: { name: "Kari", email: "kari@example.no", message: "Hei" },
    },
  );

it.each<[string, Pick<Site, "status" | "liveAt">, { live: boolean; served: boolean }]>([
  ["a draft", { status: "draft", liveAt: null }, { live: false, served: true }],
  ["a live site nobody claimed", { status: "draft", liveAt: since }, { live: true, served: true }],
  ["a claimed site", { status: "claimed", liveAt: since }, { live: true, served: true }],
  [
    "a claimed site made private",
    { status: "claimed", liveAt: null },
    { live: false, served: true },
  ],
  [
    "an archived site that was live",
    { status: "archived", liveAt: since },
    { live: false, served: false },
  ],
])("%s sends e-mail, takes bookings and answers on its slug only when live", async (...row) => {
  const [, state, { live, served }] = row;
  await db.update(sites).set(state).where(eq(sites.id, siteId));
  await db.delete(formSubmissions);
  mail.sent.length = 0;

  const { hostLabel, liveAt } = await getSite(deps, principal, siteId);
  expect({ onSlug: hostLabel === "salong", live: liveAt !== null }).toEqual({ onSlug: live, live });

  if (!served) {
    expect(await outcomeOf(info())).toMatch(/^booking_not_found/);
    expect(await outcomeOf(submit())).toMatch(/^form_not_found/);
    return;
  }
  expect((await info()).open).toBe(live);
  expect((await submit()).mailStatus).toBe(live ? "pending" : "skipped");
  await mail.deliver();
  expect(mail.sent).toHaveLength(live ? 1 : 0);
});

it("takes no bookings and messages the plan of a live site leaves out", async () => {
  const live = { status: "claimed" as const, liveAt: since };
  await db
    .update(sites)
    .set({ ...live, plan: "small" })
    .where(eq(sites.id, siteId));
  expect(await info()).toEqual({ open: false });
  expect(await outcomeOf(submit())).toMatch(/^form_not_found/);
  await db.update(sites).set({ plan: "full" }).where(eq(sites.id, siteId));
  expect((await info()).open).toBe(true);
  expect(await outcomeOf(submit())).toBe("done");
});

describe("making a site live", () => {
  it.each<[string, () => Principal, string]>([
    ["a platform admin", () => userPrincipal(crypto.randomUUID(), "a@example.com", true), "done"],
    ["a key with workspace:admin", () => principal, "done"],
    ["an owner", () => owner, "forbidden:platform_admin_only"],
    [
      "a key without it",
      () =>
        keyPrincipal(
          (principal as Extract<Principal, { kind: "api_key" }>).workspaceId,
          allScopes.filter((scope) => scope !== "workspace:admin"),
        ),
      "forbidden:missing_scope",
    ],
  ])("by %s: %s", async (_who, by, outcome) => {
    await db.update(sites).set({ status: "draft", liveAt: null }).where(eq(sites.id, siteId));
    expect(await outcomeOf(setSiteLive(deps, by(), siteId, true))).toBe(outcome);
    const [row] = await db.select().from(sites).where(eq(sites.id, siteId));
    expect(row?.liveAt !== null).toBe(outcome === "done");
  });

  it("keeps the time it went live when it already is, and records only real changes", async () => {
    await db.update(sites).set({ status: "draft", liveAt: since }).where(eq(sites.id, siteId));
    await db.delete(auditLog);
    expect((await setSiteLive(deps, principal, siteId, true)).liveAt).toBe(since.toISOString());
    expect((await setSiteLive(deps, principal, siteId, false)).liveAt).toBeNull();
    const actions = await db.select({ action: auditLog.action }).from(auditLog);
    expect(actions).toEqual([{ action: "site.go_private" }]);
  });
});
