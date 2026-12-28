import {
  bookingSettings,
  createDb,
  customers,
  eq,
  formSubmissions,
  pages,
  siteMembers,
  sites,
  users,
} from "@forge/db";
import { truncateAll } from "@forge/db/testing";
import { type PlanExtras, planModules } from "@forge/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  allScopes,
  apiTestDatabaseUrl,
  keyPrincipal,
  seedSite,
  seedWorkspace,
  testApiConfig,
  testPlans,
  testServices,
  userPrincipal,
} from "../../test/support";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import { operations } from "../operations";
import { createEmployee, updateEmployee } from "./bookings/setup";
import { createClaimLink, redeemClaim } from "./claims";
import { checkPlans, entitlementsOf } from "./entitlements";
import { createInvite } from "./members";
import { createPage } from "./pages";
import { setSitePlan } from "./plans";
import { publishSite, rollbackSite } from "./publish";
import { getSite, setSiteLive, updateSiteSettings } from "./sites";

const { db, close } = createDb(apiTestDatabaseUrl(), { max: 4 });
const deps = testServices(db, { plans: testPlans });
const unrestricted = testServices(db);
let workspaceId = "";
let key: Principal;
let seeded = 0;

beforeAll(async () => {
  await truncateAll(db);
  workspaceId = await seedWorkspace(db, "plans");
  key = keyPrincipal(workspaceId, allScopes);
});
afterAll(() => close());

/** A site with the plan and extras, or none. */
async function planned(plan: string | null, planExtras: PlanExtras = {}) {
  const site = await seedSite(db, workspaceId, `site-${++seeded}`);
  await db.update(sites).set({ plan, planExtras }).where(eq(sites.id, site.siteId));
  return site;
}

const withForm = [{ id: "contact", type: "contact" as const, props: {} }];

const setHome = (homeId: string, sections: typeof withForm) =>
  db.update(pages).set({ doc: { sections } }).where(eq(pages.id, homeId));

async function seedPerson(email: string): Promise<string> {
  const [row] = await db
    .insert(users)
    .values({ provider: "test", subject: email, email })
    .returning();
  if (!row) throw new Error("No user");
  return row.id;
}

/** `done`, or the refusal's reason, else its code. */
const outcomeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "done",
    (error: unknown) =>
      error instanceof AppError
        ? ((error.details as { reason?: string } | undefined)?.reason ?? error.code)
        : error,
  );

it.each<[string, Parameters<typeof entitlementsOf>, object | null]>([
  ["a deployment without plans", [null, { plan: "small", planExtras: {} }], null],
  ["a site without a plan", [testPlans, { plan: null, planExtras: {} }], null],
  [
    "a plan",
    [testPlans, { plan: "small", planExtras: {} }],
    { modules: new Set(), limits: testPlans.plans.small?.limits },
  ],
  [
    "a plan with extras",
    [testPlans, { plan: "small", planExtras: { modules: ["customers"], limits: { pages: 3 } } }],
    {
      modules: new Set(["customers"]),
      limits: { ...testPlans.plans.small?.limits, pages: 3 },
    },
  ],
  [
    "a plan of every module",
    [testPlans, { plan: "full", planExtras: {} }],
    { modules: new Set(planModules), limits: {} },
  ],
])("resolves what %s allows", (_name, args, expected) => {
  expect(entitlementsOf(...args)).toEqual(expected);
});

describe("modules outside the plan", () => {
  const run = (name: string, principal: Principal, input: Record<string, unknown>) => {
    const operation = operations.find((o) => o.name === name);
    if (!operation) throw new Error(`No function ${name}`);
    return outcomeOf(operation.run({ deps, principal }, input));
  };

  it.each([
    "updateBookingSettings",
    "createBookingEmployee",
    "createBooking",
    "askForFeedback",
    "updateFeedback",
    "createCustomer",
    "saveDataSource",
    "saveCustomSection",
  ])("refuses %s, and keeps the site from strangers", async (name) => {
    const { siteId } = await planned("small");
    const strangerKey = keyPrincipal(await seedWorkspace(db, `stranger-${seeded}`), allScopes);
    expect(await run(name, key, { siteId })).toBe("not_in_plan");
    expect(await run(name, strangerKey, { siteId })).toBe("not_found");
  });

  it("lets a business read, export and delete what it has", async () => {
    const { siteId } = await planned("small");
    const [customer] = await db.insert(customers).values({ siteId, name: "Kari" }).returning();
    expect((await getSite(deps, key, siteId)).modules).toMatchObject({
      customers: "read_only",
      booking: "off",
    });
    for (const name of ["listCustomers", "exportCustomers"])
      expect(await run(name, key, { siteId })).toBe("done");
    expect(await run("deleteCustomer", key, { siteId, customerId: customer?.id })).toBe("done");
  });
});

describe("limits", () => {
  const email = () => `${crypto.randomUUID()}@example.com`;
  const languages = (...locales: ("en-GB" | "sv-SE")[]) => ({
    settings: { languages: locales.map((locale) => ({ locale, live: false })) },
  });
  let n = 0;

  it.each<[string, PlanExtras, (siteId: string) => Promise<unknown>]>([
    [
      "pages",
      { limits: { pages: 2 } },
      (siteId) => createPage(deps, key, siteId, { path: `/side-${++n}`, title: "Side" }),
    ],
    [
      "languages",
      { limits: { languages: 2 } },
      async (siteId) => {
        const { settings } = await getSite(deps, key, siteId);
        const next = settings.languages ? languages("en-GB", "sv-SE") : languages("en-GB");
        return updateSiteSettings(deps, key, siteId, next);
      },
    ],
    [
      "members, with open invitations",
      { limits: { members: 1 } },
      (siteId) => createInvite(deps, key, siteId, { email: email(), roles: ["staff"] }),
    ],
    [
      "active employees",
      { limits: { employees: 1 } },
      (siteId) => createEmployee(deps, key, siteId, { name: "Anna" }),
    ],
  ])("allows the last of the %s and refuses one more", async (_name, extras, add) => {
    const { siteId } = await planned("small", extras);
    expect(await outcomeOf(add(siteId))).toBe("done");
    expect(await outcomeOf(add(siteId))).toBe("not_in_plan");
  });

  it("lets two invitations at once take only one last place", async () => {
    const { siteId } = await planned("small");
    const invite = () =>
      outcomeOf(createInvite(deps, key, siteId, { email: email(), roles: ["staff"] }));
    expect((await Promise.all([invite(), invite()])).sort()).toEqual(["done", "not_in_plan"]);
  });

  it("lets a site over its limits change and reduce what it has", async () => {
    const { siteId } = await planned("small", { limits: { employees: 0 } });
    await updateSiteSettings(unrestricted, key, siteId, languages("en-GB", "sv-SE"));
    const { id } = await createEmployee(unrestricted, key, siteId, { name: "Anna" });
    expect(await outcomeOf(updateSiteSettings(deps, key, siteId, languages("en-GB")))).toBe("done");
    const rename = { name: "Anne", active: true };
    expect(await outcomeOf(updateEmployee(deps, key, siteId, id, rename))).toBe("done");
    await updateEmployee(deps, key, siteId, id, { active: false });
    const again = updateEmployee(deps, key, siteId, id, { active: true });
    expect(await outcomeOf(again)).toBe("not_in_plan");
  });
});

it("publishes and rolls back only what the plan holds", async () => {
  const { siteId, homeId } = await planned(null);
  await setHome(homeId, withForm);
  await createPage(deps, key, siteId, { path: "/om", title: "Om" });
  const larger = await publishSite(deps, key, siteId);
  await db.update(sites).set({ plan: "small" }).where(eq(sites.id, siteId));

  const beyond = {
    code: "invalid_document",
    details: {
      issues: [
        { code: "not_in_plan", reason: "pages", path: ["pages"] },
        { code: "not_in_plan", reason: "contactForm" },
      ],
    },
  };
  await expect(publishSite(deps, key, siteId)).rejects.toMatchObject(beyond);
  await setHome(homeId, []);
  await db.delete(pages).where(eq(pages.path, "/om"));
  expect(await outcomeOf(publishSite(deps, key, siteId))).toBe("done");
  await expect(rollbackSite(deps, key, siteId, larger.id)).rejects.toMatchObject(beyond);
});

describe("setting the plan", () => {
  it.each<[string, (siteId: string) => Promise<Principal>, string]>([
    ["a platform admin", async () => userPrincipal(crypto.randomUUID(), "a@a.no", true), "done"],
    [
      "an owner",
      async (siteId) => {
        const userId = await seedPerson(`owner-${siteId}@example.com`);
        await db.insert(siteMembers).values({ siteId, userId, roles: ["owner"] });
        return userPrincipal(userId, "owner@example.com");
      },
      "platform_admin_only",
    ],
    [
      "a key without workspace:admin",
      async () => keyPrincipal(workspaceId, ["sites:read", "sites:write"]),
      "missing_scope",
    ],
  ])("by %s: %s", async (_who, by, outcome) => {
    const { siteId } = await planned("small");
    const principal = await by(siteId);
    expect(await outcomeOf(setSitePlan(deps, principal, siteId, { plan: "full" }))).toBe(outcome);
    const [row] = await db.select().from(sites).where(eq(sites.id, siteId));
    expect(row?.plan).toBe(outcome === "done" ? "full" : "small");
  });

  it("refuses a plan that lacks what the site uses, until it is removed", async () => {
    const { siteId, homeId } = await planned("full");
    await setHome(homeId, withForm);
    await publishSite(deps, key, siteId);
    await createPage(deps, key, siteId, { path: "/om", title: "Om" });
    await db.insert(bookingSettings).values({ siteId, enabled: true });
    // What the site has received stays, and keeps no one from a smaller plan.
    await db
      .insert(formSubmissions)
      .values({ siteId, pagePath: "/", sectionId: "contact", data: {}, ipHash: "" });

    const change = () => setSitePlan(deps, key, siteId, { plan: "small" });
    await expect(change()).rejects.toMatchObject({
      code: "conflict",
      details: {
        reason: "plan_exceeded",
        exceeded: [
          { module: "contactForm", where: "draft", pages: ["/"] },
          { module: "contactForm", where: "published", pages: ["/"] },
          { module: "booking", where: "settings" },
          { limit: "pages", used: 2, max: 1 },
        ],
      },
    });
    await setHome(homeId, []);
    await db.delete(pages).where(eq(pages.path, "/om"));
    await db
      .update(bookingSettings)
      .set({ enabled: false })
      .where(eq(bookingSettings.siteId, siteId));
    await publishSite(deps, key, siteId);
    expect(await outcomeOf(change())).toBe("done");
  });

  it("moves an archived site off a plan that is to be removed", async () => {
    const { siteId } = await planned("small");
    await db.update(sites).set({ status: "archived" }).where(eq(sites.id, siteId));
    expect(await outcomeOf(setSitePlan(deps, key, siteId, { plan: "full" }))).toBe("done");
  });

  it("ignores a switch that the plan the site has keeps from being turned off", async () => {
    const { siteId } = await planned("small");
    await db.insert(bookingSettings).values({ siteId, enabled: true });
    const extras: PlanExtras = { modules: ["contactForm"] };
    expect(await outcomeOf(setSitePlan(deps, key, siteId, { plan: "small", extras }))).toBe("done");
  });

  it("refuses extras whose own needs are missing", async () => {
    const { siteId } = await planned("small");
    const extras: PlanExtras = { modules: ["booking"] };
    expect(await outcomeOf(setSitePlan(deps, key, siteId, { plan: "small", extras }))).toBe(
      "validation_failed",
    );
  });

  it("comes before a site goes live, gets a claim link or is claimed", async () => {
    const { siteId } = await planned(null);
    const token = async (services: typeof deps) =>
      (await createClaimLink(services, key, siteId)).url.split("#")[1] ?? "";
    // Made before the deployment had plans.
    const older = await token(unrestricted);
    const person = userPrincipal(await seedPerson("claimer@example.com"), "claimer@example.com");
    expect([
      await outcomeOf(setSiteLive(deps, key, siteId, true)),
      await outcomeOf(token(deps)),
      await outcomeOf(redeemClaim(deps, person, older)),
    ]).toEqual(["plan_required", "plan_required", "plan_required"]);
    await setSitePlan(deps, key, siteId, { plan: "small" });
    expect(await outcomeOf(redeemClaim(deps, person, older))).toBe("done");
  });
});

describe("PLANS", () => {
  it.each([
    ["text that is not JSON", "start", "Not JSON"],
    ["a module without the one it needs", { a: ["booking"] }, "booking needs customers"],
    ["an unknown module", { a: ["bokings"] }, "plans.a.modules"],
  ])("is refused with %s", (_name, value, problem) => {
    const plans =
      typeof value === "string"
        ? value
        : JSON.stringify({
            plans: Object.fromEntries(
              Object.entries(value).map(([id, modules]) => [id, { name: id, modules }]),
            ),
          });
    expect(() => testApiConfig({ PLANS: plans })).toThrow(problem);
  });

  it("stops the start when a site has a plan it lacks", async () => {
    await planned("small");
    const { small: _, ...others } = testPlans.plans;
    await expect(checkPlans(db, { ...testPlans, plans: others })).rejects.toThrow("small");
    await expect(checkPlans(db, testPlans)).resolves.toBeDefined();
  });
});
