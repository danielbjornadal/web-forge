import { expect, it } from "vitest";
import type { SiteAction } from "../../api/types";
import { allowedScreens, startScreen } from "./site-screens";

const editor: SiteAction[] = ["read", "write", "media", "publish", "inbox", "bookings_setup"];
const staff: SiteAction[] = ["read", "inbox", "bookings"];

it.each([
  {
    who: "an editor",
    actions: editor,
    screens: [
      "edit",
      "pages",
      "media",
      "collections",
      "data-sources",
      "design",
      "settings",
      "languages",
      "publish",
      "booking-setup",
      "inbox",
    ],
    start: "edit",
  },
  { who: "staff", actions: staff, screens: ["bookings", "customers", "inbox"], start: "bookings" },
  { who: "a key that only reads", actions: ["read"] as SiteAction[], screens: [], start: null },
])("$who sees $screens and starts on $start", ({ actions, screens, start }) => {
  expect(allowedScreens(actions).map((s) => s.path)).toEqual(screens);
  expect(startScreen(actions)).toBe(start);
});
