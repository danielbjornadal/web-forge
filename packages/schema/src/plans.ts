import { z } from "zod";
import type { SiteDocument } from "./site";
import type { Issue } from "./validate";

/**
 * The parts of Web Forge a site's plan can hold or leave out. Which plans there are, and what
 * each holds, is the deployment's own choice.
 */
export const planModules = [
  "contactForm",
  "customers",
  "booking",
  "feedback",
  "dataSources",
  "customSections",
] as const;

export type PlanModule = (typeof planModules)[number];

/** The module another one builds on: a plan with the first holds the second too. */
export const moduleNeeds: Partial<Record<PlanModule, PlanModule>> = {
  booking: "customers",
  feedback: "booking",
};

/**
 * What a plan can limit the number of: pages, languages with the main one, members with the
 * open invitations, and active employees who take bookings.
 */
export const planLimits = ["pages", "languages", "members", "employees"] as const;

export type PlanLimit = (typeof planLimits)[number];

/** The most of each; one left out is not limited. */
export const planLimitsSchema = z
  .strictObject({
    pages: z.number().int().min(1),
    languages: z.number().int().min(1),
    members: z.number().int().min(1),
    employees: z.number().int().min(0),
  } satisfies Record<PlanLimit, z.ZodType>)
  .partial();

export type PlanLimits = z.infer<typeof planLimitsSchema>;

/** What a site has besides its plan: more modules, and limits in place of the plan's. */
export type PlanExtras = { modules?: PlanModule[]; limits?: PlanLimits };

/** What a site may use. */
export type Entitlements = { modules: ReadonlySet<PlanModule>; limits: PlanLimits };

/** The module every section of the type needs. A contact section needs one only for its form. */
export function sectionTypeModule(type: string): PlanModule | null {
  if (type === "booking") return "booking";
  if (type === "reviews") return "feedback";
  return type.startsWith("custom:") ? "customSections" : null;
}

/**
 * What a site document holds beyond `allowed`, as issues whose `reason` is the module or the
 * limit. The document need not be valid.
 */
export function planIssues(document: SiteDocument, allowed: Entitlements): Issue[] {
  const issues: Issue[] = [];
  const refuse = (path: Issue["path"], reason: PlanModule | PlanLimit, message: string) =>
    issues.push({ path, code: "not_in_plan", reason, message });
  const needs = (path: Issue["path"], module: PlanModule) => {
    if (!allowed.modules.has(module)) refuse(path, module, `The site's plan has no ${module}`);
  };
  const within = (path: Issue["path"], limit: PlanLimit, used: number) => {
    const most = allowed.limits[limit];
    if (most !== undefined && used > most)
      refuse(path, limit, `The site has ${used} ${limit}, and its plan allows ${most}`);
  };

  within(["pages"], "pages", document.pages.length);
  within(["site", "languages"], "languages", 1 + (document.site.languages?.length ?? 0));
  document.pages.forEach((page, pageIndex) => {
    page.sections.forEach((section, index) => {
      const path = ["pages", pageIndex, "sections", index];
      const module = sectionTypeModule(section.type);
      if (module) needs([...path, "type"], module);
      if (section.type === "contact" && section.props?.showForm !== false)
        needs([...path, "props", "showForm"], "contactForm");
    });
  });
  document.dataSources?.forEach((_, index) => {
    needs(["dataSources", index], "dataSources");
  });
  return issues;
}
