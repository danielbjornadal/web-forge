import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api } from "../api/endpoints";
import type { SiteStatus } from "../api/types";
import { useMe } from "../auth/session";
import { UserMenu } from "../auth/user-menu";
import { useI18n } from "../i18n";
import { formatDateTime } from "../i18n/format";
import { Button } from "../ui/button";
import { cx } from "../ui/cx";
import { Dialog } from "../ui/dialog";
import { FieldShell, Input } from "../ui/field";
import { Menu } from "../ui/menu";
import { Badge, type BadgeTone, EmptyState, Icon, PageHeader } from "../ui/misc";
import { useToast } from "../ui/toast";
import { useAttention } from "./attention";
import { useLiveSiteUrl } from "./site/data";
import {
  filterSites,
  isStatusFilter,
  type SiteListEntry,
  type SiteMenuAction,
  type StatusFilter,
  siteMenuActions,
  statusFilters,
  useSiteList,
} from "./sites-data";

const statusTone: Record<SiteStatus, BadgeTone> = {
  draft: "warn",
  claimed: "ok",
  archived: "neutral",
};

/** The site's favicon, or the first letter of its name on the brand colour. */
function SiteIcon({ site, className }: { site: SiteListEntry; className: string }) {
  if (site.favicon)
    return (
      <img
        src={api.mediaContentPath(site.id, site.favicon.mediaId, site.favicon.variant ?? undefined)}
        alt=""
        className={cx("shrink-0 rounded-md object-contain", className)}
      />
    );
  return (
    <span
      aria-hidden="true"
      className={cx(
        "flex shrink-0 items-center justify-center rounded-md bg-brand font-semibold text-white",
        className,
      )}
    >
      {Array.from(site.name)[0]?.toUpperCase()}
    </span>
  );
}

/** The screenshot of the home page, or the site's icon on a plain surface before there is one. */
function Thumbnail({ site }: { site: SiteListEntry }) {
  if (site.thumbnailAt)
    return (
      <img
        src={api.siteThumbnailPath(site.id, site.thumbnailAt)}
        alt=""
        loading="lazy"
        className="size-full object-cover object-top"
      />
    );
  return (
    <span className="flex size-full items-center justify-center bg-brand-soft">
      <SiteIcon site={site} className="size-14 text-2xl" />
    </span>
  );
}

function SiteCard({
  site,
  actions,
  onAction,
}: {
  site: SiteListEntry;
  actions: SiteMenuAction[];
  onAction: (action: SiteMenuAction) => void;
}) {
  const { t, locale } = useI18n();
  const liveSiteUrl = useLiveSiteUrl();
  const siteUrl = liveSiteUrl(site);
  const address = site.primaryDomain ?? (siteUrl ? new URL(siteUrl).host : site.slug);
  const viewUrl = site.publishedSnapshotId && site.status !== "archived" ? siteUrl : null;
  const open = `/sites/${encodeURIComponent(site.id)}`;
  return (
    <section className="flex flex-col rounded-xl border border-line bg-white">
      <Link
        to={open}
        tabIndex={-1}
        aria-hidden="true"
        className={cx(
          "block aspect-[16/10] overflow-hidden rounded-t-xl border-b border-line bg-canvas",
          site.status === "archived" && "opacity-60 grayscale",
        )}
      >
        <Thumbnail site={site} />
      </Link>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-start gap-2.5">
          <SiteIcon site={site} className="mt-0.5 size-5 text-xs" />
          <div className="min-w-0 flex-1">
            <h2 className="truncate font-semibold">{site.name}</h2>
            <p className="truncate text-xs text-ink-soft">{address}</p>
          </div>
          {actions.length > 0 && (
            <div className="-mt-1 -mr-1">
              <Menu
                label={t.sites.actions(site.name)}
                items={actions.map((action) => ({
                  label: t.sites[action],
                  danger: action === "delete",
                  onSelect: () => onAction(action),
                }))}
              />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-soft">
          <Badge tone={statusTone[site.status]}>{t.sites.status[site.status]}</Badge>
          {site.status === "draft" && site.liveAt && <Badge tone="ok">{t.sites.live}</Badge>}
          {site.status === "claimed" && !site.liveAt && (
            <Badge tone="warn">{t.sites.private}</Badge>
          )}
          <span>
            {site.publishedAt
              ? t.sites.lastPublished(formatDateTime(site.publishedAt, locale))
              : t.sites.neverPublished}
          </span>
        </div>
        {!site.roles && <p className="text-xs text-ink-soft">{t.sites.adminAccess}</p>}
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          <Link
            to={open}
            className="inline-flex h-9 items-center rounded-md bg-brand px-4 text-sm font-medium text-white hover:bg-brand-strong"
          >
            {t.sites.open}
          </Link>
          {viewUrl && (
            <a
              href={viewUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line px-4 text-sm font-medium hover:bg-canvas"
            >
              {t.sites.view}
              <Icon name="external" />
            </a>
          )}
        </div>
      </div>
    </section>
  );
}

type Pending = { action: "archive" | "delete"; site: SiteListEntry };

/** Asks before archiving a site, and for the site's name before deleting it for good. */
function ConfirmDialog({
  pending,
  busy,
  onConfirm,
  onClose,
}: {
  pending: Pending | null;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [typed, setTyped] = useState("");
  const nameId = useId();
  const site = pending?.site;
  const isDelete = pending?.action === "delete";
  return (
    <Dialog
      open={pending !== null}
      onClose={onClose}
      title={
        site ? (isDelete ? t.sites.deleteTitle(site.name) : t.sites.archiveTitle(site.name)) : ""
      }
      closeLabel={t.common.close}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button
            variant={isDelete ? "danger" : "primary"}
            disabled={busy || (isDelete && typed.trim() !== site?.name)}
            onClick={onConfirm}
          >
            {isDelete ? t.sites.delete : t.sites.archive}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm">{isDelete ? t.sites.deleteText : t.sites.archiveText}</p>
        {isDelete && (
          <FieldShell id={nameId} label={t.sites.deleteConfirmLabel}>
            <Input
              id={nameId}
              value={typed}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setTyped(e.target.value)}
            />
          </FieldShell>
        )}
      </div>
    </Dialog>
  );
}

function StatusChips({
  status,
  counts,
  onChange,
}: {
  status: StatusFilter;
  counts: Record<StatusFilter, number>;
  onChange: (status: StatusFilter) => void;
}) {
  const { t } = useI18n();
  const chip = (filter: StatusFilter) => (
    <button
      key={filter}
      type="button"
      aria-pressed={status === filter}
      onClick={() => onChange(filter)}
      className={cx(
        "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm font-medium whitespace-nowrap",
        status === filter
          ? "border-brand-soft bg-brand-soft text-brand"
          : "border-line bg-white text-ink-soft hover:bg-canvas",
      )}
    >
      {filter === "all" ? t.sites.all : t.sites.status[filter]}
      <span className="text-xs tabular-nums">{counts[filter]}</span>
    </button>
  );
  return (
    <fieldset className="flex flex-wrap items-center gap-1.5">
      <legend className="sr-only">{t.sites.filter}</legend>
      {statusFilters.filter((filter) => filter !== "archived").map(chip)}
      <span className="ml-1 border-l border-line pl-2.5">{chip("archived")}</span>
    </fieldset>
  );
}

export function SitesScreen() {
  const { t } = useI18n();
  const me = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const isPlatformAdmin = me.data?.isPlatformAdmin === true;
  const { sites, isPending, isError } = useSiteList(me.data);
  const attention = useAttention(isPlatformAdmin).data?.length ?? 0;
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const statusParam = params.get("status");
  const status: StatusFilter = isStatusFilter(statusParam) ? statusParam : "all";
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const setParam = (key: "q" | "status", value: string) => {
    const next = new URLSearchParams(params);
    if (value && !(key === "status" && value === "all")) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const run = async (action: SiteMenuAction, site: SiteListEntry) => {
    setBusy(true);
    try {
      if (action === "archive") await api.archiveSite(site.id);
      else if (action === "restore") await api.restoreSite(site.id);
      else await api.deleteSite(site.id);
      setPending(null);
      if (action === "delete") queryClient.removeQueries({ queryKey: ["site", site.id] });
      else void queryClient.invalidateQueries({ queryKey: ["site", site.id] });
      void queryClient.invalidateQueries({ queryKey: ["sites"] });
      void queryClient.invalidateQueries({ queryKey: ["me"] });
      void queryClient.invalidateQueries({ queryKey: ["attention"] });
      const done = {
        archive: t.sites.archived,
        restore: t.sites.restored,
        delete: t.sites.deleted,
      };
      toast.show({ tone: "success", message: done[action](site.name) });
    } catch {
      toast.show({ tone: "error", message: t.common.somethingWrong });
    } finally {
      setBusy(false);
    }
  };

  const filtered = filterSites(sites, { query, status });
  const emptyText = query
    ? t.sites.noMatch
    : status === "archived"
      ? t.sites.noneArchived
      : t.sites.noneWithStatus;

  return (
    <div className="min-h-full">
      <header className="flex items-center justify-between border-b border-line bg-white px-6 py-3">
        <span className="text-sm font-semibold tracking-wide text-brand">Web Forge Studio</span>
        <UserMenu />
      </header>
      <div className="mx-auto max-w-6xl px-6 py-10">
        <PageHeader
          title={isPlatformAdmin ? t.sites.allTitle : t.sites.title}
          description={me.data ? t.sites.greeting(me.data.user.name) : undefined}
          actions={
            attention > 0 && (
              <Link
                to="/attention"
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-warn-soft px-4 text-sm font-medium text-warn hover:underline"
              >
                <Icon name="alert" />
                {t.attention.count(attention)}
              </Link>
            )
          }
        />
        {isError ? (
          <EmptyState>{t.common.loadFailed}</EmptyState>
        ) : isPending ? (
          <EmptyState>{t.common.loading}</EmptyState>
        ) : sites.length === 0 ? (
          <EmptyState>{isPlatformAdmin ? t.sites.noneAtAll : t.sites.none}</EmptyState>
        ) : (
          <>
            <div className="mb-5 flex flex-wrap items-center gap-3">
              <div className="relative min-w-56 flex-1">
                <Icon
                  name="search"
                  className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-soft"
                />
                <Input
                  type="search"
                  aria-label={t.sites.search}
                  placeholder={t.sites.search}
                  value={query}
                  onChange={(e) => setParam("q", e.target.value)}
                  className="pl-9"
                />
              </div>
              <StatusChips
                status={status}
                counts={filtered.counts}
                onChange={(next) => setParam("status", next)}
              />
            </div>
            {filtered.sites.length === 0 ? (
              <EmptyState>{emptyText}</EmptyState>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filtered.sites.map((site) => (
                  <SiteCard
                    key={site.id}
                    site={site}
                    actions={siteMenuActions(site, isPlatformAdmin)}
                    onAction={(action) =>
                      action === "restore" ? void run(action, site) : setPending({ action, site })
                    }
                  />
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <ConfirmDialog
        key={pending ? `${pending.action}-${pending.site.id}` : "closed"}
        pending={pending}
        busy={busy}
        onConfirm={() => pending && void run(pending.action, pending.site)}
        onClose={() => setPending(null)}
      />
    </div>
  );
}
