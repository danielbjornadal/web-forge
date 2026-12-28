import { type PlanLimit, type PlanModule, planLimits, planModules } from "@forge/schema";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { isApiError } from "../../api/client";
import { api } from "../../api/endpoints";
import type { PlanExcess, SitePlan } from "../../api/types";
import { type Messages, useI18n } from "../../i18n";
import { Button } from "../../ui/button";
import { Checkbox, FieldShell, Input, Select, useFieldId } from "../../ui/field";
import { Card, Icon, Notice } from "../../ui/misc";
import { useToast } from "../../ui/toast";
import { completeExtras, useSitePlan, withoutModule } from "./plan-data";

/** What has to go before the site can have the plan it was refused; empty for any other error. */
function exceededOf(error: unknown): PlanExcess[] {
  if (!isApiError(error, "conflict")) return [];
  return (error.details as { exceeded?: PlanExcess[] } | undefined)?.exceeded ?? [];
}

function excessText(excess: PlanExcess, t: Messages): string {
  if ("limit" in excess)
    return t.plan.excess.limit(t.plan.limits[excess.limit], excess.used, excess.max);
  const module = t.plan.modules[excess.module];
  return excess.where === "settings"
    ? t.plan.excess.settings(module)
    : t.plan.excess[excess.where](module, excess.pages.join(", "));
}

/** Chooses the site's plan and what it gets besides it; for platform admins. */
function PlanForm({ siteId, current }: { siteId: string; current: SitePlan }) {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const planId = useFieldId();
  const limitId = useFieldId();
  const plans = current.plans ?? [];
  const [plan, setPlan] = useState(current.plan?.id ?? "");
  const [modules, setModules] = useState<PlanModule[]>(current.extras.modules ?? []);
  const [limits, setLimits] = useState(current.extras.limits ?? {});
  const [exceeded, setExceeded] = useState<PlanExcess[]>([]);
  const [saving, setSaving] = useState(false);
  const chosen = plans.find((p) => p.id === plan);
  const included = chosen?.modules ?? [];
  // What was ticked under another plan may need more under this one, or be part of it.
  const extras = completeExtras(modules, included);
  const least = (limit: PlanLimit) => (limit === "employees" ? 0 : 1);
  const invalid = planLimits.some((limit) => {
    const value = limits[limit];
    return value !== undefined && (!Number.isInteger(value) || value < least(limit));
  });
  const save = async () => {
    setSaving(true);
    setExceeded([]);
    try {
      const saved = await api.setSitePlan(siteId, plan, {
        modules: extras,
        limits,
      });
      queryClient.setQueryData(["site-plan", siteId], saved);
      setModules(saved.extras.modules ?? []);
      await queryClient.invalidateQueries({ queryKey: ["site", siteId] });
      void queryClient.invalidateQueries({ queryKey: ["draft", siteId] });
      toast.show({ tone: "success", message: t.common.saved });
    } catch (error) {
      const found = exceededOf(error);
      setExceeded(found);
      if (found.length === 0) toast.show({ tone: "error", message: t.common.somethingWrong });
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      className="space-y-4 border-t border-line pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <FieldShell id={planId} label={t.plan.choose} required>
        <Select
          id={planId}
          value={plan}
          className="w-60"
          onChange={(e) => {
            setPlan(e.target.value);
            setExceeded([]);
          }}
        >
          {!current.plan && <option value="" />}
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </FieldShell>
      {chosen && (
        <>
          {included.length < planModules.length && (
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-sm font-medium">{t.plan.extraModules}</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {planModules
                  .filter((module) => !included.includes(module))
                  .map((module) => (
                    <Checkbox
                      key={module}
                      label={t.plan.modules[module]}
                      checked={extras.includes(module)}
                      onChange={(e) =>
                        setModules(
                          e.target.checked ? [...extras, module] : withoutModule(extras, module),
                        )
                      }
                    />
                  ))}
              </div>
            </fieldset>
          )}
          <fieldset>
            <legend className="mb-1 text-sm font-medium">{t.plan.extraLimits}</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {planLimits.map((limit) => (
                <FieldShell key={limit} id={`${limitId}-${limit}`} label={t.plan.limits[limit]}>
                  <Input
                    id={`${limitId}-${limit}`}
                    type="number"
                    min={least(limit)}
                    step={1}
                    placeholder={String(chosen.limits[limit] ?? t.plan.unlimited)}
                    value={limits[limit] ?? ""}
                    onChange={(e) => {
                      const { [limit]: _, ...others } = limits;
                      setLimits(
                        e.target.value === ""
                          ? others
                          : { ...others, [limit]: e.target.valueAsNumber },
                      );
                    }}
                  />
                </FieldShell>
              ))}
            </div>
          </fieldset>
        </>
      )}
      {exceeded.length > 0 && (
        <Notice tone="danger">
          <p>{t.plan.exceeded}</p>
          <ul className="mt-1 list-disc pl-5">
            {exceeded.map((excess) => (
              <li key={JSON.stringify(excess)}>{excessText(excess, t)}</li>
            ))}
          </ul>
        </Notice>
      )}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={!chosen || invalid || saving}>
          {saving ? t.common.saving : t.common.save}
        </Button>
      </div>
    </form>
  );
}

/**
 * The site's plan, with how much of it is used, and where to read about the others. Platform
 * admins change it here. Nothing where sites have no plans.
 */
export function PlanCard({ siteId }: { siteId: string }) {
  const { t } = useI18n();
  const { data } = useSitePlan(siteId);
  if (!data || (!data.plan && !data.plans?.length)) return null;
  const { plan, modules, limits, usage, upgradeUrl, plans } = data;
  const shown = planLimits.filter((limit) => limit !== "employees" || modules.includes("booking"));
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">
            {plan ? t.plan.titled(plan.name) : t.plan.title}
          </h2>
          <p className="mt-0.5 text-sm text-ink-soft">
            {plan ? modules.map((module) => t.plan.modules[module]).join(" · ") : t.plan.none}
          </p>
        </div>
        {upgradeUrl && (
          <a
            href={upgradeUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-sm text-brand hover:underline"
          >
            {t.plan.seePlans}
            <Icon name="external" className="size-3.5" />
          </a>
        )}
      </div>
      {plan && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {shown.map((limit) => {
            const max = limits[limit];
            return (
              <div key={limit}>
                <dt className="text-xs text-ink-soft">{t.plan.limits[limit]}</dt>
                <dd className="text-sm font-medium tabular-nums">
                  {max === undefined ? usage[limit] : t.plan.usage(usage[limit], max)}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      {plans && plans.length > 0 && <PlanForm siteId={siteId} current={data} />}
    </Card>
  );
}
