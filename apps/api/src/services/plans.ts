import { eq, type Site, sites, snapshots } from "@forge/db";
import {
  type Entitlements,
  moduleNeeds,
  type PlanExtras,
  type PlanLimit,
  type PlanLimits,
  type PlanModule,
  planIssues,
  planLimits,
  planLimitsSchema,
  planModules,
  type SiteDocument,
} from "@forge/schema";
import { z } from "zod";
import { authorizeSite } from "../auth/authorize";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import { recordAudit } from "./audit";
import { lockSiteBookings, readBookingSettings } from "./bookings/common";
import type { DbOrTx } from "./db";
import type { ServiceDeps } from "./deps";
import { assembleDraft } from "./draft";
import {
  allows,
  countActiveEmployees,
  countMembers,
  countPages,
  entitlementsOf,
  type Plan,
  withExtras,
} from "./entitlements";
import { languageCount } from "./sites";

/**
 * The plan of a site: what it is, how much of it the site uses, and changing it. Anyone who may
 * read the site reads it; only the operator changes it, never the site's owner.
 */

export type PlanView = {
  id: string;
  name: string;
  modules: PlanModule[];
  limits: PlanLimits;
};

export type SitePlanView = {
  /** Null for a site without a plan, and on a deployment without plans: nothing is restricted. */
  plan: { id: string; name: string } | null;
  extras: PlanExtras;
  /** What the site may use, with its extras. */
  modules: PlanModule[];
  limits: PlanLimits;
  usage: Record<PlanLimit, number>;
  upgradeUrl: string | null;
  /** The plans to choose from, for those who may set it; empty on a deployment without plans. */
  plans?: PlanView[];
};

/** Something the site uses that a plan does not hold, and has to go before the site can have it. */
export type PlanExcess =
  /** On these pages of the draft or the published site; data sources belong to no page. */
  | { module: PlanModule; where: "draft" | "published"; pages: string[] }
  /** Switched on in the booking setup. */
  | { module: PlanModule; where: "settings" }
  | { limit: PlanLimit; used: number; max: number };

const inOrder = ({ modules }: Entitlements) => planModules.filter((module) => modules.has(module));

function planView([id, plan]: [string, Plan]): PlanView {
  const entitlements = withExtras(plan, {});
  return { id, name: plan.name, modules: inOrder(entitlements), limits: entitlements.limits };
}

const mayPlan = (principal: Principal) =>
  principal.kind === "user"
    ? principal.isPlatformAdmin
    : principal.scopes.includes("workspace:admin");

async function planUsage(db: DbOrTx, site: Site, now: Date): Promise<Record<PlanLimit, number>> {
  return {
    pages: await countPages(db, site.id),
    languages: languageCount(site.settings),
    members: await countMembers(db, site.id, now),
    employees: await countActiveEmployees(db, site.id),
  };
}

async function sitePlanView(
  deps: Pick<ServiceDeps, "clock" | "plans">,
  db: DbOrTx,
  principal: Principal,
  site: Site,
): Promise<SitePlanView> {
  const { plans } = deps;
  const allowed = entitlementsOf(plans, site);
  const plan = site.plan === null ? undefined : plans?.plans[site.plan];
  return {
    plan: site.plan !== null && plan ? { id: site.plan, name: plan.name } : null,
    extras: plan ? site.planExtras : {},
    modules: allowed ? inOrder(allowed) : [...planModules],
    limits: allowed?.limits ?? {},
    usage: await planUsage(db, site, deps.clock.now()),
    upgradeUrl: plans?.upgradeUrl ?? null,
    ...(mayPlan(principal) && { plans: Object.entries(plans?.plans ?? {}).map(planView) }),
  };
}

export async function getSitePlan(
  deps: Pick<ServiceDeps, "db" | "clock" | "plans">,
  principal: Principal,
  siteId: string,
): Promise<SitePlanView> {
  const site = await authorizeSite(deps.db, principal, siteId, "read");
  return sitePlanView(deps, deps.db, principal, site);
}

export const setSitePlanInputSchema = z.strictObject({
  plan: z.string().max(100),
  /** What the site gets besides the plan; replaces the extras it has. */
  extras: z
    .strictObject({
      modules: z
        .array(z.enum(planModules))
        .transform((modules) => planModules.filter((module) => modules.includes(module)))
        .optional(),
      limits: planLimitsSchema.optional(),
    })
    .default({}),
});

export type SetSitePlanInput = z.input<typeof setSitePlanInputSchema>;

/** The pages of a document by the module they need and `allowed` lacks; data sources have none. */
function moduleExcess(
  document: SiteDocument,
  allowed: Entitlements,
  where: "draft" | "published",
): PlanExcess[] {
  const pages = new Map<PlanModule, Set<string>>();
  for (const { reason, path } of planIssues(document, { ...allowed, limits: {} })) {
    const module = reason as PlanModule;
    const on = pages.get(module) ?? new Set();
    pages.set(module, on);
    const page = path[0] === "pages" ? document.pages[Number(path[1])] : undefined;
    if (page) on.add(page.path);
  }
  return [...pages].map(([module, on]) => ({ module, where, pages: [...on] }));
}

/**
 * What the site uses beyond `allowed`, in its draft, on the published site and in its setup. A
 * switch of a module it does not have now has no effect, and only its plan keeps it from being
 * turned off, so it does not count.
 */
async function planExcess(
  { plans, clock }: Pick<ServiceDeps, "clock" | "plans">,
  db: DbOrTx,
  site: Site,
  allowed: Entitlements,
): Promise<PlanExcess[]> {
  const [snapshot] =
    site.publishedSnapshotId === null
      ? []
      : await db
          .select({ document: snapshots.document })
          .from(snapshots)
          .where(eq(snapshots.id, site.publishedSnapshotId));
  const published = snapshot?.document;
  const settings = await readBookingSettings(db, site.id);
  const switchedOn: [PlanModule, boolean][] = [
    ["booking", settings.enabled],
    ["feedback", settings.feedbackEnabled],
  ];
  const usage = await planUsage(db, site, clock.now());
  const used = {
    ...usage,
    pages: Math.max(usage.pages, published?.pages.length ?? 0),
    languages: Math.max(usage.languages, published ? languageCount(published.site) : 0),
  };
  return [
    ...moduleExcess(await assembleDraft(db, site), allowed, "draft"),
    ...(published ? moduleExcess(published, allowed, "published") : []),
    ...switchedOn.flatMap(([module, on]): PlanExcess[] =>
      on && allows(plans, site, module) && !allowed.modules.has(module)
        ? [{ module, where: "settings" }]
        : [],
    ),
    ...planLimits.flatMap((limit): PlanExcess[] => {
      const max = allowed.limits[limit];
      return max !== undefined && used[limit] > max ? [{ limit, used: used[limit], max }] : [];
    }),
  ];
}

/**
 * Gives the site a plan, with extras in place of those it has. Of people, only a platform admin
 * may. A plan that does not hold everything the site uses is refused with `409 conflict` and
 * `details.reason` `plan_exceeded`, with what has to go first in `details.exceeded`, so changing
 * a plan never breaks a live site.
 */
export async function setSitePlan(
  deps: Pick<ServiceDeps, "db" | "clock" | "plans">,
  principal: Principal,
  siteId: string,
  input: SetSitePlanInput,
): Promise<SitePlanView> {
  const { plan: id, extras } = setSitePlanInputSchema.parse(input);
  // An archived site too: the API does not start while any site has a plan it lacks.
  const authorized = await authorizeSite(deps.db, principal, siteId, "manage_members", {
    allowArchived: true,
  });
  if (principal.kind === "user" && !principal.isPlatformAdmin)
    throw new AppError("forbidden", "Only a platform admin can change the plan of a site", {
      reason: "platform_admin_only",
    });
  if (!deps.plans)
    throw new AppError("conflict", "This installation has no plans", { reason: "no_plans" });
  const { plans } = deps.plans;
  const plan = Object.hasOwn(plans, id) ? plans[id] : undefined;
  if (!plan)
    throw new AppError("validation_failed", `Unknown plan ${id}`, [
      { path: ["plan"], message: `Known plans: ${Object.keys(plans).join(", ")}` },
    ]);
  const allowed = withExtras(plan, extras);
  for (const module of allowed.modules) {
    const need = moduleNeeds[module];
    if (need && !allowed.modules.has(need))
      throw new AppError("validation_failed", `${module} needs ${need}`, [
        { path: ["extras", "modules"], message: `${module} needs ${need}` },
      ]);
  }
  return deps.db.transaction(async (tx) => {
    // Bookings before the site, as everything that changes both locks them.
    await lockSiteBookings(tx, authorized.id);
    const [site] = await tx.select().from(sites).where(eq(sites.id, authorized.id)).for("update");
    if (!site) throw new AppError("not_found", "Site not found");
    const exceeded = await planExcess(deps, tx, site, allowed);
    if (exceeded.length > 0)
      throw new AppError("conflict", `The site uses more than the plan ${plan.name} holds`, {
        reason: "plan_exceeded",
        exceeded,
      });
    const [row] = await tx
      .update(sites)
      .set({ plan: id, planExtras: extras })
      .where(eq(sites.id, site.id))
      .returning();
    if (!row) throw new AppError("not_found", "Site not found");
    await recordAudit(tx, {
      actor: principal,
      workspaceId: row.workspaceId,
      siteId: row.id,
      action: "site.set_plan",
      details: { from: site.plan, to: id, extras },
    });
    return sitePlanView(deps, tx, principal, row);
  });
}
