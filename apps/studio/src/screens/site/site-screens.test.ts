import { expect, it } from "vitest";
import type { SiteAction } from "../../api/types";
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

it.each([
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
  { who: "a key that only reads", actions: ["read"] as SiteAction[], groups: {}, start: null },
])("$who sees the groups $groups and starts on $start", ({ actions, groups, start }) => {
  const shown = allowedGroups(actions);
  expect(Object.fromEntries(shown.map((g) => [g.id, g.screens.map((s) => s.path)]))).toEqual(
    groups,
  );
  expect(shown.map((g) => g.id)).toEqual(Object.keys(groups));
  expect(allowedScreens(actions).map((s) => s.path)).toEqual(Object.values(groups).flat());
  expect(startScreen(actions)).toBe(start);
});
