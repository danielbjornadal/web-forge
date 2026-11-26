import type { MediaKind } from "@forge/schema";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { isApiError } from "../../api/client";
import { api } from "../../api/endpoints";
import type { MediaUsage, MediaView } from "../../api/types";
import {
  DropZone,
  ImportByUrl,
  MediaThumb,
  useMediaIntake,
} from "../../editor/fields/media-picker";
import { useMediaLibrary } from "../../editor/media";
import { useI18n } from "../../i18n";
import { formatBytes, formatDateTime } from "../../i18n/format";
import { Button } from "../../ui/button";
import { Dialog } from "../../ui/dialog";
import { FieldShell, Input, useFieldId } from "../../ui/field";
import { EmptyState, Notice, PageHeader, Spinner } from "../../ui/misc";
import { Tabs } from "../../ui/tabs";
import { useToast } from "../../ui/toast";
import { usePages } from "./data";
import { SiteScreen } from "./site-layout";

type Filter = "all" | MediaKind;

function MediaDetails({
  siteId,
  media,
  onClose,
}: {
  siteId: string;
  media: MediaView | null;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const queryClient = useQueryClient();
  const pages = usePages(siteId);
  const altId = useFieldId();
  const nameId = useFieldId();
  const [alt, setAlt] = useState("");
  const [filename, setFilename] = useState("");
  const [usages, setUsages] = useState<MediaUsage[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setAlt(media?.alt ?? "");
    setFilename(media?.filename ?? "");
    setUsages(null);
  }, [media]);

  if (!media) return null;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["media", siteId] });

  const save = async () => {
    setBusy(true);
    try {
      await api.updateMedia(siteId, media.id, {
        alt: alt.trim() ? alt.trim() : null,
        filename: filename.trim() ? filename.trim() : null,
      });
      await refresh();
      toast.show({ tone: "success", message: t.common.saved });
      onClose();
    } catch {
      toast.show({ tone: "error", message: t.common.somethingWrong });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api.deleteMedia(siteId, media.id);
      await refresh();
      toast.show({ message: t.media.deleted });
      onClose();
    } catch (error) {
      if (isApiError(error, "media_in_use"))
        setUsages((error.details as { usages?: MediaUsage[] } | undefined)?.usages ?? []);
      else toast.show({ tone: "error", message: t.common.somethingWrong });
    } finally {
      setBusy(false);
    }
  };

  const usageText = (usage: MediaUsage) => {
    switch (usage.in) {
      case "page":
        return t.media.usedOnPage(
          pages.data?.find((p) => p.id === usage.pageId)?.title ?? usage.pagePath,
        );
      case "settings":
        return t.media.usedInSettings;
      case "item":
        return t.media.usedInCollection;
      case "published_snapshot":
        return t.media.usedLive;
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={media.filename ?? t.media.file}
      size="lg"
      closeLabel={t.common.close}
      footer={
        <>
          <Button variant="ghost" className="mr-auto text-danger" disabled={busy} onClick={remove}>
            {t.common.delete}
          </Button>
          <Button onClick={onClose}>{t.common.cancel}</Button>
          <Button variant="primary" disabled={busy} onClick={save}>
            {t.common.save}
          </Button>
        </>
      }
    >
      <div className="grid gap-5 sm:grid-cols-[14rem_1fr]">
        <MediaThumb
          siteId={siteId}
          media={media}
          className="aspect-square rounded-lg border border-line"
        />
        <div className="space-y-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-ink-soft">{t.media.type}</dt>
            <dd>{media.mime}</dd>
            {media.width && media.height && (
              <>
                <dt className="text-ink-soft">{t.media.size}</dt>
                <dd>
                  {media.width} × {media.height}
                </dd>
              </>
            )}
            <dt className="text-ink-soft">{t.media.fileSize}</dt>
            <dd>{formatBytes(media.byteSize, locale)}</dd>
            <dt className="text-ink-soft">{t.media.added}</dt>
            <dd>{formatDateTime(media.createdAt, locale)}</dd>
          </dl>
          {media.kind === "image" && (
            <FieldShell id={altId} label={t.media.altText} help={t.media.altHelp}>
              <Input
                id={altId}
                value={alt}
                maxLength={300}
                onChange={(e) => setAlt(e.target.value)}
              />
            </FieldShell>
          )}
          <FieldShell id={nameId} label={t.media.filename}>
            <Input
              id={nameId}
              value={filename}
              maxLength={255}
              onChange={(e) => setFilename(e.target.value)}
            />
          </FieldShell>
          {usages && (
            <Notice tone="warn">
              <p className="font-medium">{t.media.inUse}</p>
              <ul className="mt-1 list-disc pl-5">
                {usages.map((usage, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: usages have no id
                  <li key={index}>{usageText(usage)}</li>
                ))}
              </ul>
            </Notice>
          )}
        </div>
      </div>
    </Dialog>
  );
}

export function MediaScreen() {
  const { siteId = "" } = useParams();
  const { t } = useI18n();
  const toast = useToast();
  const library = useMediaLibrary(siteId);
  const intake = useMediaIntake(siteId);
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<MediaView | null>(null);
  const [importing, setImporting] = useState(false);
  const items = (library.data ?? []).filter((m) => filter === "all" || m.kind === filter);

  useEffect(() => {
    if (intake.error) toast.show({ tone: "error", message: intake.error });
  }, [intake.error, toast]);

  return (
    <SiteScreen wide>
      <PageHeader
        title={t.media.title}
        description={t.media.intro}
        actions={<Button onClick={() => setImporting(true)}>{t.media.importButton}</Button>}
      />
      <div className="space-y-6">
        <DropZone busy={intake.busy} onFiles={(files) => void intake.upload(files)} />
        <Tabs
          label={t.media.filter}
          value={filter}
          onChange={setFilter}
          tabs={[
            { id: "all", label: t.media.kinds.all },
            { id: "image", label: t.media.kinds.image },
            { id: "document", label: t.media.kinds.document },
            { id: "video", label: t.media.kinds.video },
            { id: "audio", label: t.media.kinds.audio },
          ]}
        />
        {library.isPending ? (
          <Spinner label={t.common.loading} />
        ) : items.length === 0 ? (
          <EmptyState>{t.media.empty}</EmptyState>
        ) : (
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
            {items.map((media) => (
              <li key={media.id}>
                <button
                  type="button"
                  onClick={() => setSelected(media)}
                  className="block w-full overflow-hidden rounded-xl border border-line bg-white text-left hover:border-brand"
                >
                  <MediaThumb siteId={siteId} media={media} className="aspect-square" />
                  <span className="block truncate px-2.5 py-1.5 text-xs">
                    {media.filename ?? media.id}
                  </span>
                  {media.kind === "image" && !media.alt && (
                    <span className="block px-2.5 pb-1.5 text-xs text-warn">{t.media.noAlt}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <MediaDetails siteId={siteId} media={selected} onClose={() => setSelected(null)} />
      <Dialog
        open={importing}
        onClose={() => setImporting(false)}
        title={t.media.importButton}
        closeLabel={t.common.close}
      >
        <ImportByUrl
          busy={intake.busy}
          onImport={async (url) => {
            if (await intake.importUrl(url)) setImporting(false);
          }}
        />
      </Dialog>
    </SiteScreen>
  );
}
