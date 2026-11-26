import type { Section } from "@forge/schema";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import type { CollectionView, PageSummary } from "../../../api/types";
import { FieldsEditor } from "../../../editor/fields/fields-editor";
import type { FieldErrors } from "../../../editor/validation";
import { useI18n } from "../../../i18n";
import { cx } from "../../../ui/cx";
import { Icon, Notice } from "../../../ui/misc";
import type { SectionTypeInfo } from "../data";

/** Opens and focuses the field a click in the preview pointed at, or the closest field around it. */
function useFocusField(
  container: RefObject<HTMLElement | null>,
  focus: { path: string; nonce: number } | null,
) {
  useEffect(() => {
    if (!focus || !container.current) return;
    const root = container.current;
    const timer = setTimeout(() => {
      const fields = [...root.querySelectorAll<HTMLElement>("[data-field-path]")];
      let best: HTMLElement | undefined;
      let bestLength = -1;
      for (const element of fields) {
        const path = element.dataset.fieldPath ?? "";
        if (
          (focus.path === path || focus.path.startsWith(`${path}.`)) &&
          path.length > bestLength
        ) {
          best = element;
          bestLength = path.length;
        }
      }
      if (!best) return;
      best.scrollIntoView({ block: "center", behavior: "smooth" });
      const control = best.querySelector<HTMLElement>(
        "input:not([type=hidden]):not([disabled]), textarea, select, [contenteditable=true], button",
      );
      control?.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(timer);
  }, [focus, container]);
}

export function SectionPanel({
  siteId,
  section,
  info,
  errors,
  focus,
  pages,
  collections,
  onChange,
  title,
  actions,
  notice,
}: {
  siteId: string;
  section: Section;
  info: SectionTypeInfo;
  errors: FieldErrors;
  focus: { path: string; nonce: number } | null;
  pages: readonly PageSummary[];
  collections: readonly CollectionView[];
  onChange: (change: { props?: Record<string, unknown>; variant?: string }) => void;
  title: ReactNode;
  actions?: ReactNode;
  notice?: ReactNode;
}) {
  const { t, schemaText } = useI18n();
  const container = useRef<HTMLDivElement>(null);
  useFocusField(container, focus);
  const variant = section.variant ?? info.variants[0]?.id;
  return (
    <div ref={container} className="space-y-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        {actions && <div className="flex gap-1">{actions}</div>}
      </div>
      {notice}
      {info.variants.length > 1 && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t.editor.layout}</legend>
          <div className="grid grid-cols-2 gap-2">
            {info.variants.map((v) => (
              <label
                key={v.id}
                className={cx(
                  "flex cursor-pointer flex-col rounded-lg border px-3 py-2 text-sm",
                  v.id === variant
                    ? "border-brand bg-brand-soft"
                    : "border-line bg-white hover:border-brand/50",
                )}
              >
                <input
                  type="radio"
                  name={`variant-${section.id}`}
                  value={v.id}
                  checked={v.id === variant}
                  onChange={() => onChange({ variant: v.id })}
                  className="sr-only"
                />
                <span className="flex items-center gap-1 font-medium">
                  {v.id === variant && <Icon name="check" className="text-brand" />}
                  {schemaText(v.label)}
                </span>
                <span className="text-xs text-ink-soft">{schemaText(v.description)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {Object.keys(errors).length > 0 && <Notice tone="warn">{t.editor.fixToSave}</Notice>}
      <FieldsEditor
        siteId={siteId}
        pages={pages}
        collections={collections}
        fields={info.fields}
        value={section.props}
        errors={errors}
        focus={focus}
        onChange={(props) => onChange({ props })}
      />
    </div>
  );
}
