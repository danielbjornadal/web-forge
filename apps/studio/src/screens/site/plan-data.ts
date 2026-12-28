import { moduleNeeds, type PlanLimit, type PlanModule } from "@forge/schema";
import { useQuery } from "@tanstack/react-query";
import { isApiError } from "../../api/client";
import { api } from "../../api/endpoints";
import type { ModuleAccess } from "../../api/types";
import type { Messages } from "../../i18n";
import { useSite } from "./data";

export function useSitePlan(siteId: string) {
  return useQuery({ queryKey: ["site-plan", siteId], queryFn: () => api.getSitePlan(siteId) });
}

/** What the site can do with the module; `on` until the site is loaded. */
export function useModule(siteId: string, module: PlanModule): ModuleAccess {
  return useSite(siteId).data?.modules[module] ?? "on";
}

/** What a refusal because of the site's plan means for the person; undefined for any other error. */
export function planRefusal(error: unknown, t: Messages): string | undefined {
  if (!isApiError(error)) return undefined;
  const { reason, limit, max } = (error.details ?? {}) as {
    reason?: unknown;
    limit?: PlanLimit;
    max?: number;
  };
  if (reason === "plan_required") return t.plan.required;
  if (reason !== "not_in_plan") return undefined;
  return limit && max !== undefined ? t.plan.full[limit](max) : t.plan.notIncluded;
}

/** The extra modules with what they need, without the plan's own, `included`. */
export function completeExtras(
  extras: readonly PlanModule[],
  included: readonly PlanModule[],
): PlanModule[] {
  const complete = new Set<PlanModule>();
  for (const extra of extras)
    for (let need: PlanModule | undefined = extra; need; need = moduleNeeds[need])
      if (!included.includes(need)) complete.add(need);
  return [...complete];
}

/** The extra modules without `module` and those that need it. */
export function withoutModule(extras: readonly PlanModule[], module: PlanModule): PlanModule[] {
  const needs = (extra: PlanModule): boolean => {
    const need = moduleNeeds[extra];
    return extra === module || (need !== undefined && needs(need));
  };
  return extras.filter((extra) => !needs(extra));
}
