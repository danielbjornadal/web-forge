import { type Issue, siteLanguages, translationProgress } from "@forge/schema";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { isApiError } from "../../api/client";
import { api } from "../../api/endpoints";
import type { DraftResult, SiteView } from "../../api/types";
import { type PublishBlocker, preparePublish } from "../../editor/publish-check";
import { useI18n } from "../../i18n";
import { Button } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { Notice, Spinner } from "../../ui/misc";
import { useToast } from "../../ui/toast";
import { useLiveSiteUrl } from "./data";
import { IssuesList } from "./issues-list";
import { languageName } from "./languages-data";

/**
 * Confirms a publish with a short summary of the draft. `beforeOpen` saves what is
 * pending first, so the summary and the publish see every edit; a header or footer edit
 * the server has not stored blocks the publish until the owner deals with it.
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
  const { t, locale } = useI18n();
  const liveSiteUrl = useLiveSiteUrl();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<DraftResult | null>(null);
  const [blockers, setBlockers] = useState<PublishBlocker[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const [issues, setIssues] = useState<Issue[] | null>(null);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` runs the check again on Try again.
  useEffect(() => {
    if (!open) return;
    let live = true;
    setDraft(null);
    setBlockers([]);
    setFailed(false);
    setIssues(null);
    preparePublish(site.id, { getDraft: api.getDraft, beforeOpen })
      .then((prepared) => {
        if (!live) return;
        if (prepared.kind === "blocked") {
          setBlockers(prepared.blockers);
          return;
        }
        setDraft(prepared.draft);
        setIssues(prepared.draft.issues);
        queryClient.setQueryData(["draft", site.id], prepared.draft);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [open, site.id, beforeOpen, queryClient, attempt]);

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
      {failed ? (
        <div className="space-y-3">
          <Notice tone="danger">{t.common.loadFailed}</Notice>
          <Button size="sm" onClick={retry}>
            {t.common.tryAgain}
          </Button>
        </div>
      ) : blockers.length > 0 ? (
        <div className="space-y-3 text-sm">
          <ul className="space-y-2">
            {blockers.map((blocker) => (
              <li key={blocker.key}>
                <Notice tone="warn">{t.publish.blocker(blocker.key, blocker.kind)}</Notice>
              </li>
            ))}
          </ul>
          <Link
            to={`/sites/${encodeURIComponent(site.id)}/edit?section=${blockers[0]?.key ?? "header"}`}
            onClick={onClose}
            className="font-medium text-brand underline"
          >
            {t.publish.openEditor}
          </Link>
        </div>
      ) : !draft ? (
        <Spinner label={t.publish.checking} />
      ) : blocked ? (
        <div className="space-y-3">
          <Notice tone="warn">{t.publish.fixFirst(issues?.length ?? 0)}</Notice>
          <IssuesList
            siteId={site.id}
            issues={issues ?? []}
            document={draft.document}
            onNavigate={onClose}
          />
        </div>
      ) : (
        <div className="space-y-3 text-sm">
          <p>{t.publish.summary(draft.document.pages.length)}</p>
          {siteLanguages(draft.document, "published").map((language) => {
            const { translated, total } = translationProgress(draft.document, language);
            if (translated >= total) return null;
            return (
              <Notice key={language} tone="warn" className="space-y-1">
                <p>
                  {t.languages.untranslated(languageName(language, locale), total - translated)}
                </p>
                <Link
                  to={`/sites/${encodeURIComponent(site.id)}/languages?${new URLSearchParams({ locale: language })}`}
                  onClick={onClose}
                  className="font-medium underline"
                >
                  {t.languages.translate}
                </Link>
              </Notice>
            );
          })}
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
