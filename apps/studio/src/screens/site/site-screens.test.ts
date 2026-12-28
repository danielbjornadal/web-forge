import { type PlanModule, planModules } from "@forge/schema";
import { expect, it } from "vitest";
import type { ModuleAccess, SiteAction } from "../../api/types";
import { allowedGroups, allowedScreens, startScreen } from "./site-screens";

const owner: SiteAction[] = [
  "read",
  "write",
  "media",
  "publish",
  "manage_members",
  "inbox",
  "bookings",
  "bookings_setup",
];
const editor: SiteAction[] = ["read", "write", "media", "publish", "inbox", "bookings_setup"];
const staff: SiteAction[] = ["read", "inbox", "bookings"];
const website = [
  "edit",
  "pages",
  "media",
  "collections",
  "data-sources",
  "design",
  "languages",
  "publish",
];

/** Every module on, but for those in `other`. */
const modules = (other: Partial<Record<PlanModule, ModuleAccess>> = {}) => ({
  ...(Object.fromEntries(planModules.map((m) => [m, "on"])) as Record<PlanModule, ModuleAccess>),
  ...other,
});

it.each<{
  who: string;
  actions: SiteAction[];
  plan?: Partial<Record<PlanModule, ModuleAccess>>;
  groups: Record<string, string[]>;
  start: string | null;
}>([
  {
    who: "an owner",
    actions: owner,
    groups: {
      website,
      daily: ["bookings", "customers", "feedback", "inbox"],
      setup: ["settings", "booking-setup", "members", "domains"],
    },
    start: "edit",
  },
  {
    who: "an editor",
    actions: editor,
    groups: { website, daily: ["inbox"], setup: ["settings", "booking-setup"] },
    start: "edit",
  },
  {
    who: "staff",
    actions: staff,
    groups: { daily: ["bookings", "customers", "feedback", "inbox"] },
    start: "bookings",
  },
  {
    who: "staff on a plan without booking that has customers left",
    actions: staff,
    plan: { booking: "off", feedback: "off", customers: "read_only" },
    groups: { daily: ["customers", "inbox"] },
    start: "customers",
  },
  { who: "a key that only reads", actions: ["read"], groups: {}, start: null },
])("$who sees the groups $groups and starts on $start", ({ actions, plan, groups, start }) => {
  const site = { actions, modules: modules(plan) };
  const shown = allowedGroups(site);
  expect(Object.fromEntries(shown.map((g) => [g.id, g.screens.map((s) => s.path)]))).toEqual(
    groups,
  );
  expect(shown.map((g) => g.id)).toEqual(Object.keys(groups));
  expect(allowedScreens(site).map((s) => s.path)).toEqual(Object.values(groups).flat());
  expect(startScreen(site)).toBe(start);
});
