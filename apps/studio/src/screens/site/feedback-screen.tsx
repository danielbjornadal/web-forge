import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { isApiError } from "../../api/client";
import type { FeedbackStatus, FeedbackView } from "../../api/types";
import { type Messages, useI18n } from "../../i18n";
import { formatDateTime } from "../../i18n/format";
import { Button } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { Card, EmptyState, Notice, PageHeader, Spinner } from "../../ui/misc";
import { Tabs } from "../../ui/tabs";
import { useToast } from "../../ui/toast";
import { FEEDBACK_PAGE_SIZE, useFeedback, useFeedbackActions } from "./feedback-data";
import { useModule } from "./plan-data";
import { Rating } from "./rating";
import { SiteScreen } from "./site-layout";

const statuses: FeedbackStatus[] = ["pending", "published", "hidden", "private"];

/** What a refused change means for the person, from the API's error. */
function failureMessage(error: unknown, t: Messages): string {
  if (isApiError(error, "forbidden")) {
    const reason = (error.details as { reason?: unknown } | undefined)?.reason;
    return reason === "site_archived" ? t.site.archived : t.site.notAllowed;
  }
  if (isApiError(error, "not_found")) return t.feedback.gone;
  return t.common.somethingWrong;
}

function FeedbackCard({
  feedback,
  busy,
  canChange,
  onStatus,
  onDelete,
}: {
  feedback: FeedbackView;
  busy: boolean;
  /** Whether comments are put on the website and taken off it, not only read and deleted. */
  canChange: boolean;
  onStatus: (status: "published" | "hidden") => void;
  onDelete: () => void;
}) {
  const { t, locale } = useI18n();
  const { booking, customer, status } = feedback;
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Rating value={feedback.rating} />
        <span className="text-xs text-ink-soft">{formatDateTime(feedback.createdAt, locale)}</span>
      </div>
      {feedback.comment ? (
        <p className="text-sm break-words whitespace-pre-wrap">{feedback.comment}</p>
      ) : (
        <p className="text-sm text-ink-soft">{t.feedback.noComment}</p>
      )}
      <p className="text-xs text-ink-soft">
        <Link
          to={`../customers?customer=${encodeURIComponent(customer.id)}`}
          className="text-brand hover:underline"
        >
          {customer.name}
        </Link>
        {` · ${booking.service} · ${booking.employee} · ${formatDateTime(booking.startsAt, locale)}`}
      </p>
      {feedback.comment && (
        <p className="text-xs text-ink-soft">
          {status === "private"
            ? t.feedback.keptPrivate
            : feedback.displayName
              ? t.feedback.shownAs(feedback.displayName)
              : t.feedback.shownWithoutName}
        </p>
      )}
      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        {canChange && (status === "pending" || status === "hidden") && (
          <Button size="sm" variant="primary" disabled={busy} onClick={() => onStatus("published")}>
            {t.feedback.publish}
          </Button>
        )}
        {canChange && (status === "pending" || status === "published") && (
          <Button size="sm" disabled={busy} onClick={() => onStatus("hidden")}>
            {t.feedback.hide}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="text-danger"
          disabled={busy}
          onClick={onDelete}
        >
          {t.common.delete}
        </Button>
      </div>
    </Card>
  );
}

/** What customers thought of their bookings, and which comments the website shows. */
export function FeedbackScreen() {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const toast = useToast();
  const [status, setStatus] = useState<FeedbackStatus>("pending");
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<FeedbackView | null>(null);
  const canChange = useModule(siteId, "feedback") === "on";
  const list = useFeedback(siteId, status, page);
  const actions = useFeedbackActions(siteId);
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;

  useEffect(() => {
    if (page > 0 && list.data && list.data.items.length === 0) setPage((p) => p - 1);
  }, [page, list.data]);

  const run = async (action: () => Promise<void>, message: string) => {
    setBusy(true);
    try {
      await action();
      toast.show({ tone: "success", message });
    } catch (error) {
      toast.show({ tone: "error", message: failureMessage(error, t) });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!deleting) return;
    await run(() => actions.remove(deleting.id), t.feedback.deleted);
    setDeleting(null);
  };

  const from = page * FEEDBACK_PAGE_SIZE + 1;
  const to = Math.min(total, (page + 1) * FEEDBACK_PAGE_SIZE);
  return (
    <SiteScreen>
      <PageHeader title={t.feedback.title} description={t.feedback.intro} />
      <div className="mb-4">
        <Tabs
          label={t.feedback.filter}
          tabs={statuses.map((id) => ({ id, label: t.feedback.statuses[id] }))}
          value={status}
          onChange={(id) => {
            setStatus(id);
            setPage(0);
          }}
        />
      </div>
      {list.isPending ? (
        <Spinner label={t.common.loading} />
      ) : list.isError ? (
        <Notice tone="danger">{t.common.loadFailed}</Notice>
      ) : total === 0 ? (
        <EmptyState>{t.feedback.none[status]}</EmptyState>
      ) : (
        <div className="space-y-3">
          {items.map((feedback) => (
            <FeedbackCard
              key={feedback.id}
              feedback={feedback}
              busy={busy}
              canChange={canChange}
              onStatus={(next) =>
                void run(() => actions.setStatus(feedback.id, next), t.feedback.changed[next])
              }
              onDelete={() => setDeleting(feedback)}
            />
          ))}
          {total > FEEDBACK_PAGE_SIZE && (
            <nav aria-label={t.feedback.pages} className="flex items-center justify-between gap-2">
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
      )}
      <Dialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title={t.feedback.deleteTitle}
        size="sm"
        closeLabel={t.common.close}
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>{t.common.cancel}</Button>
            <Button variant="danger" disabled={busy} onClick={() => void remove()}>
              {t.common.delete}
            </Button>
          </>
        }
      >
        <p className="text-sm">{t.feedback.deleteText}</p>
      </Dialog>
    </SiteScreen>
  );
}
