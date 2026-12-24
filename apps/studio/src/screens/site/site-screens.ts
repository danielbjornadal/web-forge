import type { SiteAction } from "../../api/types";
import type { Messages } from "../../i18n";

/** The parts of the navigation: building the site, daily work, and setting it up. */
export type SiteScreenGroup = "website" | "daily" | "setup";

/** A screen of a site, in navigation order, with the action a member needs to use it. */
export type SiteScreenEntry = {
  path: string;
  action: SiteAction;
  group: SiteScreenGroup;
  label: (t: Messages) => string;
};

export const siteScreens: readonly SiteScreenEntry[] = [
  { path: "edit", action: "write", group: "website", label: (t) => t.nav.editor },
  { path: "pages", action: "write", group: "website", label: (t) => t.nav.pages },
  { path: "media", action: "media", group: "website", label: (t) => t.nav.media },
  { path: "collections", action: "write", group: "website", label: (t) => t.nav.collections },
  { path: "data-sources", action: "write", group: "website", label: (t) => t.nav.dataSources },
  { path: "design", action: "write", group: "website", label: (t) => t.nav.design },
  { path: "languages", action: "write", group: "website", label: (t) => t.nav.languages },
  { path: "publish", action: "publish", group: "website", label: (t) => t.nav.publish },
  { path: "bookings", action: "bookings", group: "daily", label: (t) => t.nav.bookings },
  { path: "customers", action: "bookings", group: "daily", label: (t) => t.nav.customers },
  { path: "feedback", action: "bookings", group: "daily", label: (t) => t.nav.feedback },
  { path: "inbox", action: "inbox", group: "daily", label: (t) => t.nav.inbox },
  { path: "settings", action: "write", group: "setup", label: (t) => t.nav.settings },
  {
    path: "booking-setup",
    action: "bookings_setup",
    group: "setup",
    label: (t) => t.nav.bookingSetup,
  },
  { path: "members", action: "manage_members", group: "setup", label: (t) => t.nav.members },
  { path: "domains", action: "manage_members", group: "setup", label: (t) => t.nav.domains },
];

const groupOrder: readonly SiteScreenGroup[] = ["website", "daily", "setup"];

export type SiteScreenGroupEntry = {
  id: SiteScreenGroup;
  label: (t: Messages) => string;
  screens: SiteScreenEntry[];
};

/** The screens the actions allow, in navigation order. */
export function allowedScreens(actions: readonly SiteAction[]): SiteScreenEntry[] {
  return siteScreens.filter((screen) => actions.includes(screen.action));
}

/** The groups with at least one screen the actions allow, in navigation order. */
export function allowedGroups(actions: readonly SiteAction[]): SiteScreenGroupEntry[] {
  const screens = allowedScreens(actions);
  return groupOrder.flatMap((id) => {
    const inGroup = screens.filter((screen) => screen.group === id);
    return inGroup.length > 0
      ? [{ id, label: (t: Messages) => t.nav.groups[id], screens: inGroup }]
      : [];
  });
}

/** Where a site opens: the first screen the actions allow, or null when none does. */
export function startScreen(actions: readonly SiteAction[]): string | null {
  return allowedScreens(actions)[0]?.path ?? null;
}
