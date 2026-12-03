import type { ReactNode } from "react";
import { NavLink, Outlet, useParams } from "react-router";
import { useMe } from "../../auth/session";
import { UserMenu } from "../../auth/user-menu";
import { useI18n } from "../../i18n";
import { cx } from "../../ui/cx";
import { Icon, Notice, Spinner } from "../../ui/misc";
import { liveSiteUrl, useSite } from "./data";
import { useUnreadCount } from "./inbox-data";

export function SiteLayout() {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const site = useSite(siteId);
  const unread = useUnreadCount(siteId).data ?? 0;
  const me = useMe();
  const role = me.data?.sites.find((s) => s.id === siteId)?.role;
  const canManage = role === "owner" || me.data?.isPlatformAdmin;
  const base = `/sites/${encodeURIComponent(siteId)}`;
  const links: { to: string; label: string; badge?: number }[] = [
    { to: `${base}/edit`, label: t.nav.editor },
    { to: `${base}/pages`, label: t.nav.pages },
    { to: `${base}/media`, label: t.nav.media },
    { to: `${base}/collections`, label: t.nav.collections },
    { to: `${base}/data-sources`, label: t.nav.dataSources },
    { to: `${base}/design`, label: t.nav.design },
    { to: `${base}/settings`, label: t.nav.settings },
    { to: `${base}/publish`, label: t.nav.publish },
    { to: `${base}/inbox`, label: t.nav.inbox, badge: unread },
    ...(canManage
      ? [
          { to: `${base}/members`, label: t.nav.members },
          { to: `${base}/domains`, label: t.nav.domains },
        ]
      : []),
  ];
  const url = site.data ? liveSiteUrl(site.data) : null;
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-4 border-b border-line bg-white px-4 py-2">
        <NavLink
          to="/"
          className="text-sm text-ink-soft hover:text-ink"
          aria-label={t.nav.allSites}
        >
          <Icon name="chevronLeft" />
        </NavLink>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{site.data?.name ?? "…"}</p>
          {url && site.data?.publishedSnapshotId && (
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 text-xs text-ink-soft hover:text-brand"
            >
              {t.nav.viewSite}
              <Icon name="external" className="size-3" />
            </a>
          )}
        </div>
        <nav aria-label={t.nav.site} className="ml-4 flex flex-1 gap-1 overflow-x-auto">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              className={({ isActive }) =>
                cx(
                  "whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium",
                  isActive
                    ? "bg-brand-soft text-brand"
                    : "text-ink-soft hover:bg-canvas hover:text-ink",
                )
              }
            >
              {link.label}
              {link.badge ? " " : null}
              {link.badge ? (
                <span className="ml-1 inline-flex min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-xs font-semibold text-white">
                  <span aria-hidden="true">{link.badge}</span>
                  <span className="sr-only">{t.nav.unread(link.badge)}</span>
                </span>
              ) : null}
            </NavLink>
          ))}
        </nav>
        <UserMenu />
      </header>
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
          <Outlet />
        )}
      </div>
    </div>
  );
}

/** A screen of a site with the usual width and spacing. */
export function SiteScreen({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className={cx("mx-auto px-6 py-8", wide ? "max-w-6xl" : "max-w-4xl")}>{children}</div>
  );
}
