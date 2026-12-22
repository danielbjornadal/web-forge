import { useQueryClient } from "@tanstack/react-query";
import { type DragEvent, useState } from "react";
import { isApiError } from "../../api/client";
import { api } from "../../api/endpoints";
import type { MediaView } from "../../api/types";
import { useI18n } from "../../i18n";
import { Button } from "../../ui/button";
import { cx } from "../../ui/cx";
import { Dialog } from "../../ui/dialog";
import { FieldShell, Input, useFieldId } from "../../ui/field";
import { EmptyState, Icon, Notice, Spinner } from "../../ui/misc";
import { Tabs } from "../../ui/tabs";
import { mediaSrc, useMediaLibrary } from "../media";

export function MediaThumb({
  siteId,
  media,
  className,
}: {
  siteId: string;
  media: MediaView | undefined;
  className?: string;
}) {
  const src = mediaSrc(siteId, media?.kind === "image" ? media : undefined);
  return (
    <div className={cx("flex items-center justify-center overflow-hidden bg-canvas", className)}>
      {src ? (
        <img src={src} alt="" className="size-full object-cover" />
      ) : (
        <Icon name={media?.kind === "image" ? "image" : "file"} className="size-6 text-ink-soft" />
      )}
    </div>
  );
}

/** Messages for the errors an upload or import can answer. */
export function useMediaErrorText() {
  const { t } = useI18n();
  return (error: unknown): string => {
    if (isApiError(error, "payload_too_large")) return t.media.tooLarge;
    if (isApiError(error, "conflict")) return t.media.storageFull;
    if (isApiError(error, "rate_limited")) return t.media.busy;
    if (isApiError(error, "unsupported_media_type")) return t.media.unsupported;
    if (isApiError(error, "url_not_allowed")) return t.media.urlNotAllowed;
    if (isApiError(error, "fetch_failed")) return t.media.fetchFailed;
    if (isApiError(error, "validation_failed")) return t.media.invalidUrl;
    return t.common.somethingWrong;
  };
}

/** Uploading by file and importing by address, adding to the library. */
export function useMediaIntake(siteId: string) {
  const queryClient = useQueryClient();
  const errorText = useMediaErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const done = async (media: MediaView) => {
    await queryClient.invalidateQueries({ queryKey: ["media", siteId] });
    return media;
  };
  const run = async (work: () => Promise<{ media: MediaView }>) => {
    setBusy(true);
    setError(undefined);
    try {
      return await done((await work()).media);
    } catch (e) {
      setError(errorText(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return {
    busy,
    error,
    upload: (files: File[]) =>
      run(async () => {
        let last: { media: MediaView } | undefined;
        for (const file of files) last = await api.uploadMedia(siteId, file);
        if (!last) throw new Error("No file");
        return last;
      }),
    importUrl: (url: string) => run(() => api.importMedia(siteId, url)),
  };
}

export function DropZone({
  onFiles,
  accept,
  busy,
}: {
  onFiles: (files: File[]) => void;
  accept?: string;
  busy: boolean;
}) {
  const { t } = useI18n();
  const id = useFieldId();
  const [over, setOver] = useState(false);
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    const files = [...event.dataTransfer.files];
    if (files.length > 0) onFiles(files);
  };
  return (
    <label
      htmlFor={id}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={cx(
        "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center text-sm",
        over ? "border-brand bg-brand-soft" : "border-line bg-canvas hover:border-brand/50",
      )}
    >
      {busy ? (
        <Spinner label={t.media.uploading} />
      ) : (
        <Icon name="upload" className="size-6 text-ink-soft" />
      )}
      <span className="font-medium">{t.media.dropHere}</span>
      <span className="text-ink-soft">{t.media.orChoose}</span>
      <input
        id={id}
        type="file"
        multiple
        accept={accept}
        className="sr-only"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
    </label>
  );
}

export function ImportByUrl({
  onImport,
  busy,
}: {
  onImport: (url: string) => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  const id = useFieldId();
  const [url, setUrl] = useState("");
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (url.trim()) onImport(url.trim());
      }}
    >
      <FieldShell id={id} label={t.media.importLabel} className="flex-1">
        <Input
          id={id}
          type="url"
          placeholder="https://"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </FieldShell>
      <Button type="submit" disabled={busy || !url.trim()}>
        {t.media.import}
      </Button>
    </form>
  );
}

type PickerTab = "library" | "upload" | "url";

/** Chooses a media item of the site: from the library, by upload or by address. */
export function MediaPicker({
  siteId,
  open,
  onClose,
  onPick,
  kind,
}: {
  siteId: string;
  open: boolean;
  onClose: () => void;
  onPick: (media: MediaView) => void;
  /** Only images, or any file. */
  kind: "image" | "any";
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<PickerTab>("library");
  const library = useMediaLibrary(siteId);
  const intake = useMediaIntake(siteId);
  const items = (library.data ?? []).filter((m) => kind === "any" || m.kind === "image");
  const pick = (media: MediaView | undefined) => {
    if (!media) return;
    if (kind === "image" && media.kind !== "image") return;
    onPick(media);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={kind === "image" ? t.media.chooseImage : t.media.chooseFile}
      size="lg"
      closeLabel={t.common.close}
    >
      <div className="space-y-4">
        <Tabs
          label={t.media.source}
          value={tab}
          onChange={setTab}
          tabs={[
            { id: "library", label: t.media.library },
            { id: "upload", label: t.media.upload },
            { id: "url", label: t.media.fromAddress },
          ]}
        />
        {intake.error && <Notice tone="danger">{intake.error}</Notice>}
        {tab === "library" &&
          (library.isPending ? (
            <Spinner label={t.common.loading} />
          ) : items.length === 0 ? (
            <EmptyState>{t.media.empty}</EmptyState>
          ) : (
            <ul className="grid max-h-[60vh] grid-cols-3 gap-3 overflow-y-auto sm:grid-cols-4">
              {items.map((media) => (
                <li key={media.id}>
                  <button
                    type="button"
                    onClick={() => pick(media)}
                    className="group block w-full overflow-hidden rounded-lg border border-line text-left hover:border-brand focus-visible:border-brand"
                  >
                    <MediaThumb siteId={siteId} media={media} className="aspect-square" />
                    <span className="block truncate px-2 py-1 text-xs text-ink-soft">
                      {media.filename ?? media.id}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ))}
        {tab === "upload" && (
          <DropZone
            busy={intake.busy}
            accept={kind === "image" ? "image/*" : undefined}
            onFiles={async (files) => pick(await intake.upload(files))}
          />
        )}
        {tab === "url" && (
          <ImportByUrl
            busy={intake.busy}
            onImport={async (url) => pick(await intake.importUrl(url))}
          />
        )}
      </div>
    </Dialog>
  );
}
