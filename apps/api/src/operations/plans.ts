import { planModules } from "@forge/schema";
import { z } from "zod";
import {
  getSitePlan,
  type SitePlanView,
  setSitePlan,
  setSitePlanInputSchema,
} from "../services/plans";
import { siteId } from "./inputs";
import { operation } from "./operation";

const standard = {
  id: "standard",
  name: "Standard",
  modules: ["contactForm" as const],
  limits: { pages: 8, languages: 2, members: 3 },
};

const sitePlan: SitePlanView = {
  plan: { id: standard.id, name: standard.name },
  extras: { modules: ["customers", "booking"], limits: { employees: 1 } },
  modules: ["contactForm", "customers", "booking"],
  limits: { ...standard.limits, employees: 1 },
  usage: { pages: 4, languages: 1, members: 1, employees: 1 },
  upgradeUrl: "https://www.example.com/prices",
  plans: [standard],
};

const { plan, extras } = setSitePlanInputSchema.shape;

/** What a site may use of Web Forge, on a deployment that sells it in plans. */
export const planOperations = [
  operation({
    name: "getSitePlan",
    route: "GET /sites/:siteId/plan",
    agents: "read",
    description:
      "The plan of a site: the modules it may use, its limits (one left out is not limited) and how much it uses now, with open invitations among the members and only active employees. plan is null when nothing is restricted. plans, the ones to choose from, comes with workspace:admin. Needs sites:read.",
    input: z.strictObject({ siteId }),
    run: ({ deps, principal }, input) => getSitePlan(deps, principal, input.siteId),
    example: sitePlan,
  }),
  operation({
    name: "setSitePlan",
    route: "PUT /sites/:siteId/plan",
    agents: "confirm",
    module: null,
    description:
      "Gives a site a plan, only when asked to: it decides what the business pays for. A site needs one before it goes live or gets a claim link. A plan smaller than what the site uses is refused with plan_exceeded and what to remove first. Needs workspace:admin.",
    input: z.strictObject({
      siteId,
      plan: plan.describe("an id from the plans of getSitePlan"),
      extras: extras.describe(
        `replaces the site's extras: modules besides the plan's (${planModules.join(", ")}) and limits in place of the plan's`,
      ),
    }),
    run: ({ deps, principal }, { siteId: id, ...input }) => setSitePlan(deps, principal, id, input),
    example: sitePlan,
  }),
];
