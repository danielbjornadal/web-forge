import type { FileValue, ImageValue } from "@forge/schema";
import { type ReactNode, useState } from "react";
import { useI18n } from "../../i18n";
import { Button } from "../../ui/button";
import { Checkbox, describedBy, Input, useFieldId } from "../../ui/field";
import { useMediaLibrary } from "../media";
import { isRecord } from "../values";
import { useFieldForm } from "./context";
import type { WidgetProps } from "./fields-form";
import { MediaPicker, MediaThumb } from "./media-picker";

function Shell({
  label,
  required,
  error,
  help,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string | undefined;
  help?: string | undefined;
  children: ReactNode;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium">
        {label}
        {required && (
          <span aria-hidden="true" className="ml-0.5 text-danger">
            *
          </span>
        )}
      </legend>
      {children}
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : help ? (
        <p className="truncate text-xs text-ink-soft" title={help}>
          {help}
        </p>
      ) : null}
    </fieldset>
  );
}

export function ImageWidget({ def, value, onChange, label, help, error }: WidgetProps) {
  const { t } = useI18n();
  const { siteId } = useFieldForm();
  const library = useMediaLibrary(siteId);
  const altId = useFieldId();
  const [picking, setPicking] = useState(false);
  const image = isRecord(value) ? (value as ImageValue) : undefined;
  const media = library.data?.find((m) => m.id === image?.mediaId);
  const decorative = image?.alt === "";
  return (
    <Shell label={label} required={def.required} error={error} help={help}>
      <div className="flex gap-3">
        <MediaThumb
          siteId={siteId}
          media={media}
          className="size-20 shrink-0 rounded-lg border border-line"
        />
        <div className="flex flex-col justify-center gap-2">
          <div className="flex gap-2">
            <Button size="sm" onClick={() => setPicking(true)}>
              {image ? t.media.change : t.media.chooseImage}
            </Button>
            {image && (
              <Button size="sm" variant="ghost" onClick={() => onChange(undefined)}>
                {t.common.remove}
              </Button>
            )}
          </div>
          {image && media?.filename && (
            <span className="truncate text-xs text-ink-soft">{media.filename}</span>
          )}
        </div>
      </div>
      {image && (
        <div className="space-y-2">
          <label htmlFor={altId} className="text-sm">
            {t.media.altText}
          </label>
          <Input
            id={altId}
            value={decorative ? "" : (image.alt ?? "")}
            disabled={decorative}
            maxLength={300}
            placeholder={t.media.altPlaceholder}
            onChange={(e) => {
              const alt = e.target.value;
              const { alt: _alt, ...rest } = image;
              onChange(alt.trim() === "" ? rest : { ...rest, alt });
            }}
            {...describedBy(altId, error, undefined)}
          />
          <Checkbox
            label={t.media.decorative}
            checked={decorative}
            onChange={(e) => {
              const { alt: _alt, ...rest } = image;
              onChange(e.target.checked ? { ...rest, alt: "" } : rest);
            }}
          />
        </div>
      )}
      <MediaPicker
        siteId={siteId}
        open={picking}
        kind="image"
        onClose={() => setPicking(false)}
        onPick={(picked) =>
          onChange({ mediaId: picked.id, ...(picked.alt ? { alt: picked.alt } : {}) })
        }
      />
    </Shell>
  );
}

export function FileWidget({ def, value, onChange, label, help, error }: WidgetProps) {
  const { t } = useI18n();
  const { siteId } = useFieldForm();
  const library = useMediaLibrary(siteId);
  const [picking, setPicking] = useState(false);
  const file = isRecord(value) ? (value as FileValue) : undefined;
  const media = library.data?.find((m) => m.id === file?.mediaId);
  return (
    <Shell label={label} required={def.required} error={error} help={help}>
      <div className="flex items-center gap-3">
        <MediaThumb
          siteId={siteId}
          media={media}
          className="size-12 shrink-0 rounded-lg border border-line"
        />
        <div className="min-w-0 flex-1">
          {file && <p className="truncate text-sm">{media?.filename ?? file.mediaId}</p>}
          <div className="mt-1 flex gap-2">
            <Button size="sm" onClick={() => setPicking(true)}>
              {file ? t.media.change : t.media.chooseFile}
            </Button>
            {file && (
              <Button size="sm" variant="ghost" onClick={() => onChange(undefined)}>
                {t.common.remove}
              </Button>
            )}
          </div>
        </div>
      </div>
      <MediaPicker
        siteId={siteId}
        open={picking}
        kind="any"
        onClose={() => setPicking(false)}
        onPick={(picked) => onChange({ mediaId: picked.id })}
      />
    </Shell>
  );
}
