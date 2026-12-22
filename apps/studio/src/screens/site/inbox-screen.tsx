import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { isApiError } from "../../api/client";
import type { Submission, SubmissionStatus } from "../../api/types";
import { type Messages, useI18n } from "../../i18n";
import { formatDateTime } from "../../i18n/format";
import { Button } from "../../ui/button";
import { cx } from "../../ui/cx";
import { Dialog } from "../../ui/dialog";
import {
  Badge,
  type BadgeTone,
  Card,
  EmptyState,
  Notice,
  PageHeader,
  Spinner,
} from "../../ui/misc";
import { Tabs } from "../../ui/tabs";
import { useToast } from "../../ui/toast";
import {
  INBOX_PAGE_SIZE,
  type InboxFilter,
  mailtoHref,
  useSubmissionActions,
  useSubmissions,
} from "./inbox-data";
import { SiteScreen } from "./site-layout";

const filters: InboxFilter[] = ["all", "new", "read", "spam"];
const statusTone: Record<SubmissionStatus, BadgeTone> = {
  new: "brand",
  read: "neutral",
  spam: "warn",
};
const fieldOrder = ["name", "email", "phone", "message", "consent"] as const;

/** What a refused change means for the person, from the API's error. */
function failureMessage(error: unknown, t: Messages): string {
  if (isApiError(error, "forbidden")) {
    const reason = (error.details as { reason?: unknown } | undefined)?.reason;
    return reason === "site_archived" ? t.site.archived : t.inbox.notAllowed;
  }
  if (isApiError(error, "not_found")) return t.inbox.gone;
  return t.common.somethingWrong;
}

function MessageDetails({
  submission,
  onStatus,
  onDelete,
}: {
  submission: Submission;
  onStatus: (status: SubmissionStatus) => void;
  onDelete: () => void;
}) {
  const { t, locale } = useI18n();
  const { data } = submission;
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold">{data.name || t.inbox.noName}</h2>
          <p className="text-xs text-ink-soft">
            {t.inbox.received} {formatDateTime(submission.createdAt, locale)} · {t.inbox.page}{" "}
            <code>{submission.pagePath}</code>
          </p>
        </div>
        <Badge tone={statusTone[submission.status]}>{t.inbox.statuses[submission.status]}</Badge>
      </div>
      {submission.mailStatus === "failed" && <Notice tone="warn">{t.inbox.mailFailed}</Notice>}
      {submission.mailRetrying && <Notice tone="warn">{t.inbox.mailRetrying}</Notice>}
      {submission.mailStatus === "skipped" && (
        <Notice tone="warn">
          {submission.mailSkippedReason === "site_not_live"
            ? t.inbox.mailNotLive
            : t.inbox.mailSkipped}
        </Notice>
      )}
      <dl className="space-y-3 text-sm">
        {fieldOrder.map((field) => {
          const value = data[field];
          if (!value) return null;
          return (
            <div key={field}>
              <dt className="text-xs font-medium text-ink-soft">{t.inbox.fields[field]}</dt>
              <dd className="whitespace-pre-wrap break-words">
                {field === "email" && mailtoHref(value) ? (
                  <a href={mailtoHref(value) ?? undefined} className="text-brand hover:underline">
                    {value}
                  </a>
                ) : field === "phone" ? (
                  <a
                    href={`tel:${value.replace(/\s+/g, "")}`}
                    className="text-brand hover:underline"
                  >
                    {value}
                  </a>
                ) : (
                  value
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        {data.email && mailtoHref(data.email) && (
          <a
            href={mailtoHref(data.email) ?? undefined}
            className="inline-flex h-8 items-center rounded-md bg-brand px-2.5 text-sm font-medium text-white hover:bg-brand-strong"
          >
            {t.inbox.reply}
          </a>
        )}
        {submission.status === "new" ? (
          <Button size="sm" onClick={() => onStatus("read")}>
            {t.inbox.markRead}
          </Button>
        ) : (
          <Button size="sm" onClick={() => onStatus("new")}>
            {t.inbox.markUnread}
          </Button>
        )}
        {submission.status === "spam" ? (
          <Button size="sm" onClick={() => onStatus("read")}>
            {t.inbox.notSpam}
          </Button>
        ) : (
          <Button size="sm" onClick={() => onStatus("spam")}>
            {t.inbox.markSpam}
          </Button>
        )}
        <Button size="sm" variant="ghost" className="text-danger" onClick={onDelete}>
          {t.inbox.delete}
        </Button>
      </div>
    </Card>
  );
}

export function InboxScreen() {
  const { siteId = "" } = useParams();
  const { t, locale } = useI18n();
  const toast = useToast();
  const [filter, setFilter] = useState<InboxFilter>("all");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Submission | null>(null);
  const [deleting, setDeleting] = useState<Submission | null>(null);
  const list = useSubmissions(siteId, filter, page);
  const actions = useSubmissionActions(siteId);
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const current = (selected && items.find((s) => s.id === selected.id)) ?? selected;

  useEffect(() => {
    if (page > 0 && list.data && list.data.items.length === 0) setPage((p) => p - 1);
  }, [page, list.data]);

  const setStatus = async (submission: Submission, status: SubmissionStatus, quiet = false) => {
    try {
      setSelected(await actions.setStatus(submission.id, status));
    } catch (error) {
      if (!quiet) toast.show({ tone: "error", message: failureMessage(error, t) });
    }
  };
  const open = (submission: Submission) => {
    setSelected(submission);
    if (submission.status === "new") void setStatus(submission, "read", true);
  };
  const remove = async () => {
    if (!deleting) return;
    try {
      await actions.remove(deleting.id);
      if (selected?.id === deleting.id) setSelected(null);
      toast.show({ message: t.inbox.deleted });
    } catch (error) {
      toast.show({ tone: "error", message: failureMessage(error, t) });
    } finally {
      setDeleting(null);
    }
  };

  const from = page * INBOX_PAGE_SIZE + 1;
  const to = Math.min(total, (page + 1) * INBOX_PAGE_SIZE);

  return (
    <SiteScreen wide>
      <PageHeader title={t.inbox.title} description={t.inbox.intro} />
      <div className="mb-4">
        <Tabs
          label={t.inbox.filter}
          tabs={filters.map((id) => ({ id, label: t.inbox.filters[id] }))}
          value={filter}
          onChange={(id) => {
            setFilter(id);
            setPage(0);
            setSelected(null);
          }}
        />
      </div>
      {list.isPending ? (
        <Spinner label={t.common.loading} />
      ) : list.isError ? (
        <Notice tone="danger">{t.common.loadFailed}</Notice>
      ) : total === 0 ? (
        <EmptyState>{filter === "all" ? t.inbox.none : t.inbox.noneHere}</EmptyState>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="space-y-3">
            <Card className="p-0">
              <ul className="divide-y divide-line">
                {items.map((submission) => (
                  <li key={submission.id}>
                    <button
                      type="button"
                      aria-current={submission.id === current?.id ? "true" : undefined}
                      onClick={() => open(submission)}
                      className={cx(
                        "flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-canvas",
                        submission.id === current?.id && "bg-brand-soft",
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span
                          className={cx(
                            "block truncate text-sm",
                            submission.status === "new" ? "font-semibold" : "font-medium",
                          )}
                        >
                          {submission.data.name || submission.data.email || t.inbox.noName}
                        </span>
                        <span className="block truncate text-xs text-ink-soft">
                          {[submission.data.name && submission.data.email, submission.pagePath]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <span className="text-xs text-ink-soft">
                          {formatDateTime(submission.createdAt, locale)}
                        </span>
                        {submission.status !== "read" && (
                          <Badge tone={statusTone[submission.status]}>
                            {t.inbox.statuses[submission.status]}
                          </Badge>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
            {total > INBOX_PAGE_SIZE && (
              <nav aria-label={t.inbox.pages} className="flex items-center justify-between gap-2">
                <Button size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                  {t.inbox.previous}
                </Button>
                <span className="text-xs text-ink-soft">{t.inbox.range(from, to, total)}</span>
                <Button size="sm" disabled={to >= total} onClick={() => setPage((p) => p + 1)}>
                  {t.inbox.next}
                </Button>
              </nav>
            )}
          </div>
          {current ? (
            <MessageDetails
              submission={current}
              onStatus={(status) => void setStatus(current, status)}
              onDelete={() => setDeleting(current)}
            />
          ) : (
            <EmptyState>{t.inbox.choose}</EmptyState>
          )}
        </div>
      )}
      <Dialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title={t.inbox.delete}
        size="sm"
        closeLabel={t.common.close}
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>{t.common.cancel}</Button>
            <Button variant="danger" onClick={remove}>
              {t.common.delete}
            </Button>
          </>
        }
      >
        <p className="text-sm">{t.inbox.deleteText}</p>
      </Dialog>
    </SiteScreen>
  );
}
