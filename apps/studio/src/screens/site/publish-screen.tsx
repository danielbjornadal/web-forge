import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { isApiError } from "../../api/client";
import { api } from "../../api/endpoints";
import type { SnapshotSummary } from "../../api/types";
import { useI18n } from "../../i18n";
import { formatDateTime } from "../../i18n/format";
import { Button } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { Badge, Card, EmptyState, Icon, PageHeader, Spinner } from "../../ui/misc";
import { useToast } from "../../ui/toast";
import { useDraft, useSite } from "./data";
import { IssuesList } from "./issues-list";
import { PublishDialog } from "./publish-dialog";
import { SiteScreen } from "./site-layout";

export function PublishScreen() {
  const { siteId = "" } = useParams();
  const { t, locale } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const site = useSite(siteId);
  const draft = useDraft(siteId);
  const snapshots = useQuery({
    queryKey: ["snapshots", siteId],
    queryFn: () => api.listSnapshots(siteId),
  });
  const [publishing, setPublishing] = useState(false);
  const [rollback, setRollback] = useState<SnapshotSummary | null>(null);
  const [busy, setBusy] = useState(false);

  const confirmRollback = async () => {
    if (!rollback) return;
    setBusy(true);
    try {
      await api.rollback(siteId, rollback.id);
      await queryClient.invalidateQueries({ queryKey: ["snapshots", siteId] });
      void queryClient.invalidateQueries({ queryKey: ["site", siteId] });
      toast.show({ tone: "success", message: t.history.rolledBack(rollback.number) });
    } catch (error) {
      const message = isApiError(error, "invalid_document")
        ? t.history.beyondPlan
        : t.common.somethingWrong;
      toast.show({ tone: "error", message });
    } finally {
      setBusy(false);
      setRollback(null);
    }
  };

  const issues = draft.data?.issues ?? [];
  return (
    <SiteScreen>
      <PageHeader
        title={t.history.title}
        description={t.history.intro}
        actions={
          <Button variant="primary" disabled={!site.data} onClick={() => setPublishing(true)}>
            {t.publish.button}
          </Button>
        }
      />
      <div className="space-y-6">
        <Card>
          <h2 className="mb-2 flex items-center gap-2 text-base font-semibold">
            <Icon
              name={issues.length > 0 ? "alert" : "check"}
              className={issues.length > 0 ? "text-warn" : "text-ok"}
            />
            {issues.length > 0 ? t.issues.count(issues.length) : t.issues.allGood}
          </h2>
          {draft.isPending ? (
            <Spinner label={t.common.loading} />
          ) : (
            issues.length > 0 && (
              <IssuesList siteId={siteId} issues={issues} document={draft.data?.document} />
            )
          )}
        </Card>
        <Card>
          <h2 className="mb-3 text-base font-semibold">{t.history.versions}</h2>
          {snapshots.isPending ? (
            <Spinner label={t.common.loading} />
          ) : (snapshots.data ?? []).length === 0 ? (
            <EmptyState>{t.history.none}</EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {(snapshots.data ?? []).map((snapshot) => (
                <li key={snapshot.id} className="flex items-center gap-3 py-2.5">
                  <span className="w-12 text-sm font-medium tabular-nums">#{snapshot.number}</span>
                  <span className="text-sm">{formatDateTime(snapshot.createdAt, locale)}</span>
                  <span className="text-xs text-ink-soft">{t.history.by(snapshot.createdBy)}</span>
                  <span className="ml-auto">
                    {snapshot.isPublished ? (
                      <Badge tone="ok">{t.history.live}</Badge>
                    ) : (
                      <Button size="sm" onClick={() => setRollback(snapshot)}>
                        {t.history.restore}
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {site.data && (
        <PublishDialog site={site.data} open={publishing} onClose={() => setPublishing(false)} />
      )}
      <Dialog
        open={Boolean(rollback)}
        onClose={() => setRollback(null)}
        title={t.history.restoreTitle(rollback?.number ?? 0)}
        size="sm"
        closeLabel={t.common.close}
        footer={
          <>
            <Button onClick={() => setRollback(null)}>{t.common.cancel}</Button>
            <Button variant="primary" disabled={busy} onClick={confirmRollback}>
              {t.history.restore}
            </Button>
          </>
        }
      >
        <p className="text-sm">
          {rollback && t.history.restoreText(formatDateTime(rollback.createdAt, locale))}
        </p>
      </Dialog>
    </SiteScreen>
  );
}
