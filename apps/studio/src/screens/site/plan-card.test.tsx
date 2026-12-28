import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiError } from "../../api/client";
import { api } from "../../api/endpoints";
import type { SitePlan } from "../../api/types";
import { catalogues } from "../../i18n";
import { renderInStudio } from "../../test/support";
import { PlanCard } from "./plan-card";

vi.mock("../../api/endpoints", () => ({ api: { getSitePlan: vi.fn(), setSitePlan: vi.fn() } }));

const t = catalogues.en;

const small = {
  id: "small",
  name: "Small",
  modules: ["contactForm" as const],
  limits: { pages: 4 },
};
const sitePlan: SitePlan = {
  plan: { id: "small", name: "Small" },
  extras: {},
  modules: small.modules,
  limits: small.limits,
  usage: { pages: 3, languages: 1, members: 1, employees: 0 },
  upgradeUrl: null,
};
const show = (plan: SitePlan) => {
  vi.mocked(api.getSitePlan).mockResolvedValue(plan);
  renderInStudio(<PlanCard siteId="site-1" />);
};

beforeEach(() => vi.clearAllMocks());

it("shows an owner the plan without a way to change it", async () => {
  show(sitePlan);
  await screen.findByText(t.plan.usage(3, 4));
  expect(screen.queryByRole("button", { name: t.common.save })).toBeNull();
});

it("gives a module together with what it needs, and lists what keeps the plan from fitting", async () => {
  show({ ...sitePlan, plans: [small] });
  vi.mocked(api.setSitePlan).mockRejectedValue(
    new ApiError(409, "conflict", "", {
      reason: "plan_exceeded",
      exceeded: [{ limit: "pages", used: 5, max: 4 }],
    }),
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("checkbox", { name: t.plan.modules.booking }));
  await user.type(screen.getByRole("spinbutton", { name: t.plan.limits.employees }), "1");
  await user.click(screen.getByRole("button", { name: t.common.save }));
  await waitFor(() =>
    expect(api.setSitePlan).toHaveBeenCalledWith("site-1", "small", {
      modules: ["booking", "customers"],
      limits: { employees: 1 },
    }),
  );
  await screen.findByText(t.plan.excess.limit(t.plan.limits.pages, 5, 4));
});
