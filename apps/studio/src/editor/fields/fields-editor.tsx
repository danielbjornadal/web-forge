import type { Fields } from "@forge/schema";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { CollectionView, PageSummary } from "../../api/types";
import { useI18n } from "../../i18n";
import { Button } from "../../ui/button";
import { type FieldErrors, hasErrors, validateValues } from "../validation";
import { deepEqual } from "../values";
import { FieldFormContext, type FieldFormContextValue } from "./context";
import { FieldsForm } from "./fields-form";

export type FieldsEditorProps = {
  siteId: string;
  pages: FieldFormContextValue["pages"];
  collections: FieldFormContextValue["collections"];
  fields: Fields;
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  /** Errors to show; computed from the fields' schema when absent. */
  errors?: FieldErrors;
  focus?: FieldFormContextValue["focus"];
};

/** The form for a field list, with its errors shown inline. */
export function FieldsEditor({
  siteId,
  pages,
  collections,
  fields,
  value,
  onChange,
  errors,
  focus = null,
}: FieldsEditorProps) {
  const { t } = useI18n();
  const shown = useMemo(
    () => errors ?? validateValues(fields, value, t.errors),
    [errors, fields, value, t.errors],
  );
  const context = useMemo(
    () => ({ siteId, pages, collections, errors: shown, focus }),
    [siteId, pages, collections, shown, focus],
  );
  return (
    <FieldFormContext value={context}>
      <FieldsForm fields={fields} value={value} onChange={onChange} />
    </FieldFormContext>
  );
}

/**
 * A field list form with a Save button: Save stays disabled while a field is invalid,
 * and `onSave` receives values the fields' schema accepts.
 */
export function FieldsSaveForm({
  siteId,
  pages,
  collections,
  fields,
  initial,
  onSave,
  extraErrors,
  actions,
  forceDirty,
}: {
  siteId: string;
  pages: readonly Pick<PageSummary, "id" | "title" | "path">[];
  collections: readonly Pick<CollectionView, "id" | "name">[];
  fields: Fields;
  initial: Record<string, unknown>;
  onSave: (value: Record<string, unknown>) => Promise<void> | void;
  /** Errors from the server's last answer, by value path. */
  extraErrors?: FieldErrors;
  actions?: ReactNode;
  /** Something outside the fields changed too, so Save is offered. */
  forceDirty?: boolean;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const lastInitial = useRef(initial);
  useEffect(() => {
    if (deepEqual(lastInitial.current, initial)) return;
    lastInitial.current = initial;
    setValue(initial);
  }, [initial]);
  const errors = useMemo(
    () => ({ ...validateValues(fields, value, t.errors), ...extraErrors }),
    [fields, value, extraErrors, t.errors],
  );
  const invalid = hasErrors(validateValues(fields, value, t.errors));
  const dirty = forceDirty || !deepEqual(value, initial);
  return (
    <form
      className="space-y-5"
      onSubmit={async (event) => {
        event.preventDefault();
        if (invalid) return;
        setSaving(true);
        try {
          await onSave(value);
        } finally {
          setSaving(false);
        }
      }}
    >
      <FieldsEditor
        siteId={siteId}
        pages={pages}
        collections={collections}
        fields={fields}
        value={value}
        onChange={setValue}
        errors={errors}
      />
      <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
        {invalid && <span className="text-sm text-danger">{t.editor.fixToSave}</span>}
        {actions}
        <Button type="submit" variant="primary" disabled={invalid || saving || !dirty}>
          {saving ? t.common.saving : t.common.save}
        </Button>
      </div>
    </form>
  );
}
