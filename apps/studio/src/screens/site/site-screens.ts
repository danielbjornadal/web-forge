import type { SiteAction } from "../../api/types";
import type { Messages } from "../../i18n";

/** A screen of a site, in navigation order, with the action a member needs to use it. */
export type SiteScreenEntry = {
  path: string;
  action: SiteAction;
  label: (t: Messages) => string;
};

export const siteScreens: readonly SiteScreenEntry[] = [
  { path: "edit", action: "write", label: (t) => t.nav.editor },
  { path: "pages", action: "write", label: (t) => t.nav.pages },
  { path: "media", action: "media", label: (t) => t.nav.media },
  { path: "collections", action: "write", label: (t) => t.nav.collections },
  { path: "data-sources", action: "write", label: (t) => t.nav.dataSources },
  { path: "design", action: "write", label: (t) => t.nav.design },
  { path: "settings", action: "write", label: (t) => t.nav.settings },
  { path: "languages", action: "write", label: (t) => t.nav.languages },
  { path: "publish", action: "publish", label: (t) => t.nav.publish },
  { path: "bookings", action: "bookings", label: (t) => t.nav.bookings },
  { path: "customers", action: "bookings", label: (t) => t.nav.customers },
  { path: "booking-setup", action: "bookings_setup", label: (t) => t.nav.bookingSetup },
  { path: "inbox", action: "inbox", label: (t) => t.nav.inbox },
  { path: "members", action: "manage_members", label: (t) => t.nav.members },
  { path: "domains", action: "manage_members", label: (t) => t.nav.domains },
];

/** The screens the actions allow, in navigation order. */
export function allowedScreens(actions: readonly SiteAction[]): SiteScreenEntry[] {
  return siteScreens.filter((screen) => actions.includes(screen.action));
}

/** Where a site opens: the first screen the actions allow, or null when none does. */
export function startScreen(actions: readonly SiteAction[]): string | null {
  return allowedScreens(actions)[0]?.path ?? null;
}
