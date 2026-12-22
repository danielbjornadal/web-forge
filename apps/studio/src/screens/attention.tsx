import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../api/endpoints";
import type { AttentionItem } from "../api/types";
import { useMe } from "../auth/session";
import { UserMenu } from "../auth/user-menu";
import { type Messages, useI18n } from "../i18n";
import { formatDateTime } from "../i18n/format";
import { Card, EmptyState, Icon, PageHeader } from "../ui/misc";
import { NotFoundScreen } from "./public";

/** What needs attention on any site, read again each time a screen shows it; only a platform admin may ask. */
export function useAttention(enabled: boolean) {
  return useQuery({
    queryKey: ["attention"],
    queryFn: () => api.attention(),
    enabled,
  });
}

function describe(item: AttentionItem, t: Messages, when: (iso: string) => string) {
  const a = t.attention;
  switch (item.kind) {
    case "hidden":
      return { title: a.hidden(item.hostname), screen: "domains" };
    case "unreachable":
      return {
        title: a.unreachable[
          item.reason === "other_site"
            ? "otherSite"
            : item.reason === "no_answer"
              ? "none"
              : "error"
        ](item.hostname, item.reason.replace("http_", "")),
        detail: a.since(when(item.since)),
        screen: "domains",
      };
    case "mail":
      return {
        title: [
          ...(item.failed > 0 ? [a.mailFailed(item.failed)] : []),
          ...(item.retrying > 0 ? [a.mailRetrying(item.retrying)] : []),
        ].join(" "),
        detail: a.since(when(item.since)),
        screen: "",
      };
    case "job":
      return { title: a.job(item.name), detail: a.since(when(item.since)), screen: "" };
    case "requests":
      return {
        title: a.requests(item.waiting),
        detail: a.since(when(item.since)),
        screen: "bookings",
      };
  }
}

export function AttentionScreen() {
  const { t, locale } = useI18n();
  const isPlatformAdmin = useMe().data?.isPlatformAdmin === true;
  const attention = useAttention(isPlatformAdmin);
  if (!isPlatformAdmin) return <NotFoundScreen />;
  const items = attention.data ?? [];
  return (
    <div className="min-h-full">
      <header className="flex items-center justify-between border-b border-line bg-white px-6 py-3">
        <Link
          to="/"
          className="inline-flex items-center gap-1 text-sm text-ink-soft hover:text-ink"
        >
          <Icon name="chevronLeft" />
          {t.nav.allSites}
        </Link>
        <UserMenu />
      </header>
      <div className="mx-auto max-w-4xl px-6 py-10">
        <PageHeader title={t.attention.title} description={t.attention.intro} />
        {attention.isError ? (
          <EmptyState>{t.common.loadFailed}</EmptyState>
        ) : attention.isPending ? (
          <EmptyState>{t.common.loading}</EmptyState>
        ) : items.length === 0 ? (
          <EmptyState>{t.attention.none}</EmptyState>
        ) : (
          <Card className="p-0">
            <ul className="divide-y divide-line">
              {items.map((item) => {
                const { title, detail, screen } = describe(item, t, (iso) =>
                  formatDateTime(iso, locale),
                );
                const key = `${item.kind}:${item.site?.id}:${"hostname" in item ? item.hostname : "name" in item ? item.name : ""}`;
                return (
                  <li key={key} className="flex items-center gap-3 px-4 py-3">
                    <Icon name="alert" className="text-warn" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{title}</p>
                      <p className="text-xs text-ink-soft">
                        {[item.site?.name ?? "Web Forge", detail].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    {item.site && (
                      <Link
                        to={`/sites/${encodeURIComponent(item.site.id)}/${screen}`}
                        className="text-sm font-medium text-brand hover:underline"
                      >
                        {t.sites.open}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}
