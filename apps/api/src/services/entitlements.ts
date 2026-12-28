import {
  and,
  bookingEmployees,
  bookingFeedback,
  bookingServices,
  bookings,
  count,
  customers,
  customSections,
  dataSources,
  eq,
  formSubmissions,
  gt,
  isNotNull,
  isNull,
  pages,
  type Site,
  siteInvites,
  siteMembers,
  sites,
} from "@forge/db";
import {
  type Entitlements,
  type PlanExtras,
  type PlanLimit,
  type PlanLimits,
  type PlanModule,
  planModules,
} from "@forge/schema";
import { siteActionsOf } from "../auth/authorize";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import { type DbOrTx, isUuid } from "./db";
import type { ServiceDeps } from "./deps";

/**
 * What a site's plan lets it use. The plans are the deployment's own (`PLANS`); without them,
 * and for a site that has none yet, nothing is restricted. A plan holds for everyone who works
 * on the site: members, API keys and platform admins alike.
 */

export type Plan = {
  name: string;
  /** `all` holds every module, those that do not exist yet too. */
  modules: "all" | readonly PlanModule[];
  limits: PlanLimits;
};

export type Plans = {
  /** Where a business reads about the plans, shown in the Studio. */
  upgradeUrl: string | null;
  /** By the id a site holds as its `plan`. */
  plans: Readonly<Record<string, Plan>>;
};

type PlanDeps = Pick<ServiceDeps, "plans">;
type PlannedSite = Pick<Site, "plan" | "planExtras">;

/** A plan with a site's extras: more modules, and limits in place of the plan's. */
export function withExtras(plan: Plan, extras: PlanExtras): Entitlements {
  const included = plan.modules === "all" ? planModules : plan.modules;
  return {
    modules: new Set([...included, ...(extras.modules ?? [])]),
    limits: { ...plan.limits, ...extras.limits },
  };
}

/** What the site may use; null when nothing is restricted. */
export function entitlementsOf(plans: Plans | null, site: PlannedSite): Entitlements | null {
  if (!plans || site.plan === null) return null;
  const plan = Object.hasOwn(plans.plans, site.plan) ? plans.plans[site.plan] : undefined;
  // The API does not start with such a site; refusing here keeps it from having everything.
  if (!plan) throw new Error(`PLANS has no plan ${site.plan}, which a site has`);
  return withExtras(plan, site.planExtras);
}

/** Whether the site may use the module. */
export const allows = (plans: Plans | null, site: PlannedSite, module: PlanModule): boolean =>
  entitlementsOf(plans, site)?.modules.has(module) ?? true;

/** Refuses a site whose plan leaves the module out. */
export function requireModule(plans: Plans | null, site: PlannedSite, module: PlanModule): void {
  if (!allows(plans, site, module))
    throw new AppError("forbidden", `The site's plan has no ${module}`, {
      reason: "not_in_plan",
      module,
    });
}

/** Refuses a change that leaves the site with more than its plan allows; `used` counts after it. */
export async function requireRoom(
  plans: Plans | null,
  site: PlannedSite,
  limit: PlanLimit,
  used: () => number | Promise<number>,
): Promise<void> {
  const most = entitlementsOf(plans, site)?.limits[limit];
  if (most !== undefined && (await used()) > most)
    throw new AppError("forbidden", `The site's plan allows ${most} ${limit}`, {
      reason: "not_in_plan",
      limit,
      max: most,
    });
}

/** Refuses a site without a plan, on a deployment that has them: it would go live unrestricted. */
export function requirePlan(plans: Plans | null, site: PlannedSite): void {
  if (plans && site.plan === null)
    throw new AppError("conflict", "Give the site a plan first", { reason: "plan_required" });
}

/**
 * Refuses a call of a function that needs `module` on a site whose plan leaves it out. A site
 * the principal may not see is `not_found`, as it is to the function itself.
 */
export async function authorizeModule(
  deps: PlanDeps & Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  module: PlanModule,
): Promise<void> {
  if (!deps.plans || !isUuid(siteId)) return;
  const [site] = await deps.db.select().from(sites).where(eq(sites.id, siteId)).limit(1);
  if (!site) return;
  await siteActionsOf(deps.db, principal, site);
  requireModule(deps.plans, site, module);
}

/** The sites whose plan leaves the module out, for a job that goes through every site. */
export async function sitesWithout(
  db: DbOrTx,
  plans: Plans | null,
  module: PlanModule,
): Promise<string[]> {
  if (!plans) return [];
  const rows = await db
    .select({ id: sites.id, plan: sites.plan, planExtras: sites.planExtras })
    .from(sites)
    .where(isNotNull(sites.plan));
  return rows.filter((site) => !allows(plans, site, module)).map((site) => site.id);
}

/** The people with access to the site and its open invitations. */
export async function countMembers(db: DbOrTx, siteId: string, now: Date): Promise<number> {
  const [invites] = await db
    .select({ n: count() })
    .from(siteInvites)
    .where(
      and(
        eq(siteInvites.siteId, siteId),
        isNull(siteInvites.acceptedAt),
        isNull(siteInvites.revokedAt),
        gt(siteInvites.expiresAt, now),
      ),
    );
  // After the invitations, so that one accepted meanwhile is counted twice rather than not at all.
  const [members] = await db
    .select({ n: count() })
    .from(siteMembers)
    .where(eq(siteMembers.siteId, siteId));
  return (members?.n ?? 0) + (invites?.n ?? 0);
}

export async function countPages(db: DbOrTx, siteId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(pages).where(eq(pages.siteId, siteId));
  return row?.n ?? 0;
}

/** The employees who take bookings. */
export async function countActiveEmployees(db: DbOrTx, siteId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(bookingEmployees)
    .where(and(eq(bookingEmployees.siteId, siteId), eq(bookingEmployees.active, true)));
  return row?.n ?? 0;
}

/** Where each module keeps what a site has made or received with it. */
const holdings = {
  contactForm: [formSubmissions],
  customers: [customers],
  booking: [bookings, bookingEmployees, bookingServices],
  feedback: [bookingFeedback],
  dataSources: [dataSources],
  customSections: [customSections],
} as const satisfies Record<PlanModule, unknown>;

/**
 * `read_only` is a module outside the plan that the site still holds something of, which can be
 * read, exported and deleted.
 */
export type ModuleAccess = "on" | "read_only" | "off";

/** What the site can do with each module. */
export async function moduleAccess(
  deps: PlanDeps & Pick<ServiceDeps, "db">,
  site: Site,
): Promise<Record<PlanModule, ModuleAccess>> {
  const access = {} as Record<PlanModule, ModuleAccess>;
  for (const module of planModules) {
    if (allows(deps.plans, site, module)) {
      access[module] = "on";
      continue;
    }
    access[module] = "off";
    for (const table of holdings[module]) {
      const held = await deps.db
        .select({ id: table.id })
        .from(table)
        .where(eq(table.siteId, site.id))
        .limit(1);
      if (held.length > 0) access[module] = "read_only";
    }
  }
  return access;
}

/**
 * Checks the plans against the sites at start: throws when a site has a plan `PLANS` lacks, so
 * a mistake in it stops the new version instead of changing what sites may use. Answers the
 * modules no plan names, which only sites with a plan of `all` modules or an extra have.
 */
export async function checkPlans(db: DbOrTx, plans: Plans): Promise<{ unnamed: PlanModule[] }> {
  const used = await db
    .selectDistinct({ plan: sites.plan })
    .from(sites)
    .where(isNotNull(sites.plan));
  const missing = used.flatMap(({ plan }) =>
    plan !== null && !Object.hasOwn(plans.plans, plan) ? [plan] : [],
  );
  if (missing.length > 0)
    throw new Error(`PLANS lacks plans that sites have: ${missing.toSorted().join(", ")}`);
  const named = new Set(
    Object.values(plans.plans).flatMap(({ modules }) => (modules === "all" ? [] : modules)),
  );
  return { unnamed: planModules.filter((module) => !named.has(module)) };
}
