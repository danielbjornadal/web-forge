import { type ReactNode, useCallback, useId, useLayoutEffect, useState } from "react";
import {
  Navigate,
  NavLink,
  Outlet,
  useLocation,
  useMatch,
  useOutletContext,
  useParams,
} from "react-router";
import { UserMenu } from "../../auth/user-menu";
import { useI18n } from "../../i18n";
import { cx } from "../../ui/cx";
import { Drawer } from "../../ui/dialog";
import { Icon, Notice, Spinner } from "../../ui/misc";
import { useRequestedCount } from "./bookings-data";
import { useDueFollowUpCount } from "./customers-data";
import { useLiveSiteUrl, useSite } from "./data";
import { usePendingFeedbackCount } from "./feedback-data";
import { useUnreadCount } from "./inbox-data";
import {
  allowedGroups,
  inPlan,
  type SiteScreenEntry,
  type SiteScreenGroupEntry,
  startScreen,
} from "./site-screens";

type Badge = { count: number; label: (n: number) => string };

type SiteOutletContext = {
  menuButton: ReactNode;
  /** Takes the menu button into the screen's own toolbar; the returned function gives it back. */
  host: () => () => void;
};

/**
 * The button that opens the site's navigation, for a screen that shows it in its own
 * toolbar instead of the layout's: the layout then hides its top strip while it is mounted.
 */
export function useSiteMenuButton(): ReactNode {
  const context = useOutletContext<SiteOutletContext | undefined>();
  const host = context?.host;
  useLayoutEffect(() => host?.(), [host]);
  return context?.menuButton ?? null;
}

export function SiteLayout() {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const { pathname } = useLocation();
  const site = useSite(siteId);
  const liveSiteUrl = useLiveSiteUrl();
  const unread = useUnreadCount(siteId).data ?? 0;
  const handlesBookings = site.data?.actions.includes("bookings") === true;
  const requested = useRequestedCount(siteId, handlesBookings).data ?? 0;
  const pendingFeedback = usePendingFeedbackCount(siteId, handlesBookings).data ?? 0;
  const dueFollowUps = useDueFollowUpCount(siteId, handlesBookings).data ?? 0;
  const inEditor = useMatch({ path: "/sites/:siteId/edit", end: false }) !== null;
  // The drawer is open on the address it was opened on, so following a link closes it.
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const drawerOpen = drawerPath === pathname;
  const [hosts, setHosts] = useState(0);
  const host = useCallback(() => {
    setHosts((n) => n + 1);
    return () => setHosts((n) => n - 1);
  }, []);

  const badges: Record<string, Badge> = {
    inbox: { count: unread, label: t.nav.unread },
    bookings: { count: requested, label: t.nav.requested },
    customers: { count: dueFollowUps, label: t.nav.dueFollowUps },
    feedback: { count: pendingFeedback, label: t.nav.pendingFeedback },
  };
  const nav = (
    <SiteNav
      base={`/sites/${encodeURIComponent(siteId)}`}
      name={site.data?.name ?? "…"}
      url={site.data?.publishedSnapshotId ? liveSiteUrl(site.data) : null}
      groups={allowedGroups(site.data)}
      badges={badges}
    />
  );
  const menuButton = (
    <MenuButton
      name={site.data?.name ?? "…"}
      count={unread + requested + dueFollowUps + pendingFeedback}
      open={drawerOpen}
      onOpen={() => setDrawerPath(pathname)}
    />
  );
  const docked = !inEditor;

  return (
    <div className="flex h-full">
      {docked && (
        <aside className="hidden w-56 shrink-0 flex-col border-r border-line bg-white xl:flex">
          {nav}
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {hosts === 0 && (
          <header
            className={cx(
              "flex items-center border-b border-line bg-white px-4 py-2",
              docked && "xl:hidden",
            )}
          >
            {menuButton}
          </header>
        )}
        {site.data?.status === "archived" && (
          <Notice tone="warn" className="rounded-none">
            {t.site.archived}
          </Notice>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {site.isPending ? (
            <Spinner label={t.common.loading} className="m-6" />
          ) : site.isError ? (
            <Notice tone="danger" className="m-6">
              {t.site.notFound}
            </Notice>
          ) : (
            <Outlet context={{ menuButton, host } satisfies SiteOutletContext} />
          )}
        </div>
      </div>
      <Drawer
        open={drawerOpen}
        onClose={() => setDrawerPath(null)}
        label={t.nav.site}
        closeLabel={t.common.close}
      >
        {nav}
      </Drawer>
    </div>
  );
}

function MenuButton({
  name,
  count,
  open,
  onOpen,
}: {
  name: string;
  count: number;
  open: boolean;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onOpen}
      className="inline-flex h-9 min-w-0 items-center gap-2 rounded-md px-2 text-sm font-semibold hover:bg-canvas"
    >
      <Icon name="menu" className="size-5 text-ink-soft" />
      <span className="sr-only">{t.nav.menu}</span>
      <span className="max-w-48 truncate">{name}</span>
      {count > 0 && <CountBadge count={count} label={t.nav.attention(count)} />}
    </button>
  );
}

function CountBadge({ count, label }: { count: number; label: string }) {
  return (
    <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-xs font-semibold text-white">
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** The site's name and address, its screens by group, and the account. */
function SiteNav({
  base,
  name,
  url,
  groups,
  badges,
}: {
  base: string;
  name: string;
  url: string | null;
  groups: SiteScreenGroupEntry[];
  badges: Record<string, Badge>;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-line p-3">
        <NavLink
          to="/"
          className="inline-flex h-8 items-center gap-1 rounded-md pr-2 text-sm text-ink-soft hover:text-ink"
        >
          <Icon name="chevronLeft" />
          {t.nav.allSites}
        </NavLink>
        <div className="min-w-0 px-1">
          <p className="truncate font-semibold">{name}</p>
          {url && (
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-ink-soft hover:text-brand"
            >
              {t.nav.viewSite}
              <Icon name="external" className="size-3" />
            </a>
          )}
        </div>
      </div>
      <nav aria-label={t.nav.site} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-2 py-4">
        {groups.map((group) => (
          <div key={group.id}>
            <p
              id={`${id}-${group.id}`}
              className="px-2 pb-1 text-xs font-semibold tracking-wide text-ink-soft uppercase"
            >
              {group.label(t)}
            </p>
            <ul aria-labelledby={`${id}-${group.id}`} className="space-y-0.5">
              {group.screens.map((screen) => {
                const badge = badges[screen.path];
                return (
                  <li key={screen.path}>
                    <NavLink
                      to={`${base}/${screen.path}`}
                      className={({ isActive }) =>
                        cx(
                          "flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm font-medium",
                          isActive
                            ? "bg-brand-soft text-brand"
                            : "text-ink-soft hover:bg-canvas hover:text-ink",
                        )
                      }
                    >
                      <span className="truncate">{screen.label(t)}</span>
                      {badge?.count ? (
                        <CountBadge count={badge.count} label={badge.label(badge.count)} />
                      ) : null}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-line p-2">
        <UserMenu placement="up" withName />
      </div>
    </div>
  );
}

/** Opens the first screen of the site the signed-in person may use. */
export function SiteStart() {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const path = startScreen(useSite(siteId).data);
  if (!path)
    return (
      <Notice tone="warn" className="m-6">
        {t.site.notAllowed}
      </Notice>
    );
  return <Navigate to={path} replace />;
}

/**
 * Shows `children`, the content of `screen`, only to someone whose roles allow it, on a site
 * whose plan holds it. Above what the plan has left out and the site still holds, it says so.
 */
export function RequireScreen({
  screen,
  children,
}: {
  screen: SiteScreenEntry;
  children: ReactNode;
}) {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const site = useSite(siteId).data;
  if (!site?.actions.includes(screen.action) || !inPlan(screen, site))
    return (
      <Notice tone="warn" className="m-6">
        {site?.actions.includes(screen.action) ? t.plan.notIncluded : t.site.notAllowed}
      </Notice>
    );
  return (
    <>
      {screen.module && site.modules[screen.module] === "read_only" && (
        <Notice tone="warn" className="rounded-none">
          {t.plan.readOnly}
        </Notice>
      )}
      {children}
    </>
  );
}

/** A screen of a site with the usual width and spacing. */
export function SiteScreen({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className={cx("mx-auto px-6 py-8", wide ? "max-w-6xl" : "max-w-4xl")}>{children}</div>
  );
}
