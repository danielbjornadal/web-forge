import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../api/endpoints";
import type { SiteStatus } from "../api/types";
import { useMe } from "../auth/session";
import { UserMenu } from "../auth/user-menu";
import { useI18n } from "../i18n";
import { formatDateTime } from "../i18n/format";
import { Badge, type BadgeTone, Card, EmptyState, Icon, PageHeader } from "../ui/misc";
import { useLiveSiteUrl } from "./site/data";
import { type SiteListEntry, useSiteList } from "./sites-data";

const statusTone: Record<SiteStatus, BadgeTone> = {
  draft: "warn",
  claimed: "ok",
  archived: "neutral",
};

function SiteCard({ site }: { site: SiteListEntry }) {
  const { t, locale } = useI18n();
  const liveSiteUrl = useLiveSiteUrl();
  const details = useQuery({ queryKey: ["site", site.id], queryFn: () => api.getSite(site.id) });
  const snapshots = useQuery({
    queryKey: ["snapshots", site.id],
    queryFn: () => api.listSnapshots(site.id),
  });
  const published = snapshots.data?.find((s) => s.isPublished);
  const url = details.data && published ? liveSiteUrl(details.data) : null;
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold">{site.name}</h2>
          <p className="text-sm text-ink-soft">
            {site.roles
              ? t.members.roleList(site.roles.map((r) => t.members.roles[r]))
              : t.sites.adminAccess}
          </p>
        </div>
        <Badge tone={statusTone[site.status]}>{t.sites.status[site.status]}</Badge>
      </div>
      <p className="text-sm text-ink-soft">
        {published
          ? t.sites.lastPublished(formatDateTime(published.createdAt, locale))
          : snapshots.isPending
            ? "…"
            : t.sites.neverPublished}
      </p>
      <div className="mt-auto flex flex-wrap gap-2 pt-2">
        <Link
          to={`/sites/${encodeURIComponent(site.id)}`}
          className="inline-flex h-10 items-center rounded-md bg-brand px-4 text-sm font-medium text-white hover:bg-brand-strong"
        >
          {t.sites.open}
        </Link>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 items-center gap-1.5 rounded-md border border-line px-4 text-sm font-medium hover:bg-canvas"
          >
            {t.sites.view}
            <Icon name="external" />
          </a>
        )}
      </div>
    </Card>
  );
}

export function SitesScreen() {
  const { t } = useI18n();
  const me = useMe();
  const isPlatformAdmin = me.data?.isPlatformAdmin === true;
  const { sites, isPending, isError } = useSiteList(me.data);
  return (
    <div className="min-h-full">
      <header className="flex items-center justify-between border-b border-line bg-white px-6 py-3">
        <span className="text-sm font-semibold tracking-wide text-brand">Web Forge Studio</span>
        <UserMenu />
      </header>
      <div className="mx-auto max-w-5xl px-6 py-10">
        <PageHeader
          title={isPlatformAdmin ? t.sites.allTitle : t.sites.title}
          description={me.data ? t.sites.greeting(me.data.user.name) : undefined}
        />
        {isError ? (
          <EmptyState>{t.common.loadFailed}</EmptyState>
        ) : isPending ? (
          <EmptyState>{t.common.loading}</EmptyState>
        ) : sites.length === 0 ? (
          <EmptyState>{isPlatformAdmin ? t.sites.noneAtAll : t.sites.none}</EmptyState>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {sites.map((site) => (
              <SiteCard key={site.id} site={site} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
