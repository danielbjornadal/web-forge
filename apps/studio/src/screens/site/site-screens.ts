import type { PlanModule } from "@forge/schema";
import type { SiteAction, SiteDetails } from "../../api/types";
import type { Messages } from "../../i18n";

/** The parts of the navigation: building the site, daily work, and setting it up. */
export type SiteScreenGroup = "website" | "daily" | "setup";

/** A screen of a site, in navigation order, with what a member and the site's plan need for it. */
export type SiteScreenEntry = {
  path: string;
  action: SiteAction;
  module?: PlanModule;
  group: SiteScreenGroup;
  label: (t: Messages) => string;
};

export const siteScreens: readonly SiteScreenEntry[] = [
  { path: "edit", action: "write", group: "website", label: (t) => t.nav.editor },
  { path: "pages", action: "write", group: "website", label: (t) => t.nav.pages },
  { path: "media", action: "media", group: "website", label: (t) => t.nav.media },
  { path: "collections", action: "write", group: "website", label: (t) => t.nav.collections },
  {
    path: "data-sources",
    action: "write",
    module: "dataSources",
    group: "website",
    label: (t) => t.nav.dataSources,
  },
  { path: "design", action: "write", group: "website", label: (t) => t.nav.design },
  { path: "languages", action: "write", group: "website", label: (t) => t.nav.languages },
  { path: "publish", action: "publish", group: "website", label: (t) => t.nav.publish },
  {
    path: "bookings",
    action: "bookings",
    module: "booking",
    group: "daily",
    label: (t) => t.nav.bookings,
  },
  {
    path: "customers",
    action: "bookings",
    module: "customers",
    group: "daily",
    label: (t) => t.nav.customers,
  },
  {
    path: "feedback",
    action: "bookings",
    module: "feedback",
    group: "daily",
    label: (t) => t.nav.feedback,
  },
  {
    path: "inbox",
    action: "inbox",
    module: "contactForm",
    group: "daily",
    label: (t) => t.nav.inbox,
  },
  { path: "settings", action: "write", group: "setup", label: (t) => t.nav.settings },
  {
    path: "booking-setup",
    action: "bookings_setup",
    module: "booking",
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

/** What decides which screens a person has on a site. */
export type SiteAccess = Pick<SiteDetails, "actions" | "modules">;

/** Whether the site's plan holds the screen, or the site still has something to show on it. */
export const inPlan = (screen: SiteScreenEntry, { modules }: Pick<SiteAccess, "modules">) =>
  screen.module === undefined || modules[screen.module] !== "off";

/** The screens the actions and the plan allow, in navigation order; none before the site is loaded. */
export function allowedScreens(site: SiteAccess | undefined): SiteScreenEntry[] {
  if (!site) return [];
  return siteScreens.filter(
    (screen) => site.actions.includes(screen.action) && inPlan(screen, site),
  );
}

/** The groups with at least one screen that is allowed, in navigation order. */
export function allowedGroups(site: SiteAccess | undefined): SiteScreenGroupEntry[] {
  const screens = allowedScreens(site);
  return groupOrder.flatMap((id) => {
    const inGroup = screens.filter((screen) => screen.group === id);
    return inGroup.length > 0
      ? [{ id, label: (t: Messages) => t.nav.groups[id], screens: inGroup }]
      : [];
  });
}

/** Where a site opens: the first screen that is allowed, or null when none is. */
export function startScreen(site: SiteAccess | undefined): string | null {
  return allowedScreens(site)[0]?.path ?? null;
}
