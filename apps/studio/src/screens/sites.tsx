import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { api } from "../api/endpoints";
import type { Me } from "../api/types";
import { useMe } from "../auth/session";
import { UserMenu } from "../auth/user-menu";
import { useI18n } from "../i18n";
import { formatDateTime } from "../i18n/format";
import { Button } from "../ui/button";
import { Input } from "../ui/field";
import { Badge, type BadgeTone, Card, EmptyState, Icon, PageHeader } from "../ui/misc";
import { liveSiteUrl } from "./site/data";

const statusTone: Record<Me["sites"][number]["status"], BadgeTone> = {
  draft: "warn",
  claimed: "ok",
  archived: "neutral",
};

function SiteCard({ site }: { site: Me["sites"][number] }) {
  const { t, locale } = useI18n();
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
          <p className="text-sm text-ink-soft">{t.members.roles[site.role]}</p>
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
          to={`/sites/${encodeURIComponent(site.id)}/edit`}
          className="inline-flex h-10 items-center rounded-md bg-brand px-4 text-sm font-medium text-white hover:bg-brand-strong"
        >
          {t.sites.edit}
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
  const navigate = useNavigate();
  const [siteId, setSiteId] = useState("");
  const sites = me.data?.sites ?? [];
  return (
    <div className="min-h-full">
      <header className="flex items-center justify-between border-b border-line bg-white px-6 py-3">
        <span className="text-sm font-semibold tracking-wide text-brand">Web Forge Studio</span>
        <UserMenu />
      </header>
      <div className="mx-auto max-w-5xl px-6 py-10">
        <PageHeader
          title={t.sites.title}
          description={me.data ? t.sites.greeting(me.data.user.name) : undefined}
        />
        {sites.length === 0 ? (
          <EmptyState>{t.sites.none}</EmptyState>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {sites.map((site) => (
              <SiteCard key={site.id} site={site} />
            ))}
          </div>
        )}
        {me.data?.isPlatformAdmin && (
          <Card className="mt-8">
            <p className="text-sm">{t.sites.adminNote}</p>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (siteId.trim()) navigate(`/sites/${encodeURIComponent(siteId.trim())}/edit`);
              }}
            >
              <Input
                aria-label={t.sites.siteId}
                placeholder={t.sites.siteId}
                value={siteId}
                onChange={(e) => setSiteId(e.target.value)}
                className="max-w-sm font-mono"
              />
              <Button type="submit">{t.sites.open}</Button>
            </form>
          </Card>
        )}
      </div>
    </div>
  );
}
