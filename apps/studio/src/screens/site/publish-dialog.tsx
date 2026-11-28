import type { Issue } from "@forge/schema";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { isApiError } from "../../api/client";
import { api } from "../../api/endpoints";
import type { DraftResult, SiteView } from "../../api/types";
import { useI18n } from "../../i18n";
import { Button } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { Notice, Spinner } from "../../ui/misc";
import { useToast } from "../../ui/toast";
import { liveSiteUrl } from "./data";
import { IssuesList } from "./issues-list";

/**
 * Confirms a publish with a short summary of the draft. `beforeOpen` saves what is
 * pending first, so the summary and the publish see every edit.
 */
export function PublishDialog({
  site,
  open,
  onClose,
  beforeOpen,
}: {
  site: SiteView;
  open: boolean;
  onClose: () => void;
  beforeOpen?: () => Promise<void>;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<DraftResult | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [issues, setIssues] = useState<Issue[] | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setDraft(null);
    setIssues(null);
    (async () => {
      await beforeOpen?.();
      const result = await api.getDraft(site.id);
      if (!live) return;
      setDraft(result);
      setIssues(result.issues);
      queryClient.setQueryData(["draft", site.id], result);
    })().catch(() => {
      if (live) toast.show({ tone: "error", message: t.common.somethingWrong });
    });
    return () => {
      live = false;
    };
  }, [open, site.id, beforeOpen, queryClient, toast, t]);

  const publish = async () => {
    setPublishing(true);
    try {
      await api.publish(site.id);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["snapshots", site.id] }),
        queryClient.invalidateQueries({ queryKey: ["site", site.id] }),
      ]);
      toast.show({ tone: "success", message: t.publish.published });
      onClose();
    } catch (error) {
      if (isApiError(error, "invalid_document"))
        setIssues((error.details as { issues?: Issue[] } | undefined)?.issues ?? []);
      else toast.show({ tone: "error", message: t.common.somethingWrong });
    } finally {
      setPublishing(false);
    }
  };

  const url = liveSiteUrl(site);
  const blocked = (issues?.length ?? 0) > 0;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t.publish.title}
      closeLabel={t.common.close}
      footer={
        <>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button variant="primary" disabled={!draft || blocked || publishing} onClick={publish}>
            {publishing ? t.publish.publishing : t.publish.confirm}
          </Button>
        </>
      }
    >
      {!draft ? (
        <Spinner label={t.publish.checking} />
      ) : blocked ? (
        <div className="space-y-3">
          <Notice tone="warn">{t.publish.fixFirst(issues?.length ?? 0)}</Notice>
          <IssuesList siteId={site.id} issues={issues ?? []} document={draft.document} onNavigate={onClose} />
        </div>
      ) : (
        <div className="space-y-3 text-sm">
          <p>{t.publish.summary(draft.document.pages.length)}</p>
          {url && (
            <p className="text-ink-soft">
              {t.publish.goesTo}{" "}
              <a href={url} target="_blank" rel="noreferrer" className="text-brand underline">
                {url.replace(/^https?:\/\//, "")}
              </a>
            </p>
          )}
          <p className="text-ink-soft">{t.publish.undoHint}</p>
        </div>
      )}
    </Dialog>
  );
}
