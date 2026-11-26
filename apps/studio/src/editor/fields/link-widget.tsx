import type { LinkTarget, LinkValue } from "@forge/schema";
import { useEffect, useState } from "react";
import { useI18n } from "../../i18n";
import { Checkbox, describedBy, FieldShell, Input, Select, useFieldId } from "../../ui/field";
import { isRecord } from "../values";
import { useFieldForm } from "./context";
import type { WidgetProps } from "./fields-form";

export type LinkKind = "page" | "url" | "email" | "phone";

/** How a link target is entered: which kind, and the text of its input. */
export type LinkDraft = { kind: LinkKind; pageId: string; text: string; newTab: boolean };

export function kindOf(target: Partial<LinkTarget> | undefined): LinkKind {
  if (target?.type === "page") return "page";
  const href = target?.type === "url" ? (target.href ?? "") : "";
  if (href.startsWith("mailto:")) return "email";
  if (href.startsWith("tel:")) return "phone";
  return "url";
}

export function draftOf(
  target: (Partial<LinkTarget> & { newTab?: boolean }) | undefined,
): LinkDraft {
  const kind = kindOf(target);
  const href = target?.type === "url" ? (target.href ?? "") : "";
  return {
    kind,
    pageId: target?.type === "page" ? (target.pageId ?? "") : "",
    text: kind === "email" ? href.slice(7) : kind === "phone" ? href.slice(4) : href,
    newTab: Boolean(target?.newTab),
  };
}

/** The schema's link target for what was entered: `mailto:` and `tel:` are added for e-mail and phone. */
export function targetOf(draft: LinkDraft): LinkTarget {
  if (draft.kind === "page") return { type: "page", pageId: draft.pageId };
  const text = draft.text.trim();
  if (draft.kind === "email") return { type: "url", href: `mailto:${text}` };
  if (draft.kind === "phone") return { type: "url", href: `tel:${text}` };
  return { type: "url", href: text };
}

/** Inputs for a link target: kind, page or address, and opening in a new tab. */
export function LinkTargetFields({
  draft,
  onChange,
  error,
  allowNone,
}: {
  draft: LinkDraft | null;
  onChange: (draft: LinkDraft | null) => void;
  error?: string | undefined;
  allowNone?: boolean;
}) {
  const { t } = useI18n();
  const { pages } = useFieldForm();
  const kindId = useFieldId();
  const targetId = useFieldId();
  const kinds: { id: LinkKind; label: string }[] = [
    { id: "page", label: t.link.page },
    { id: "url", label: t.link.url },
    { id: "email", label: t.link.email },
    { id: "phone", label: t.link.phone },
  ];
  const placeholder = {
    page: "",
    url: "https://",
    email: t.link.emailPlaceholder,
    phone: "+47 22 33 44 55",
  };
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-2">
        <div>
          <label htmlFor={kindId} className="sr-only">
            {t.link.kind}
          </label>
          <Select
            id={kindId}
            value={draft?.kind ?? ""}
            onChange={(e) => {
              const kind = e.target.value as LinkKind | "";
              if (kind === "") return onChange(null);
              onChange({
                kind,
                pageId: draft?.pageId || pages[0]?.id || "",
                text: draft && draft.kind === kind ? draft.text : "",
                newTab: draft?.newTab ?? false,
              });
            }}
          >
            {allowNone && <option value="">{t.link.none}</option>}
            {!allowNone && !draft && <option value="">{t.fields.choose}</option>}
            {kinds.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </Select>
        </div>
        {draft && (
          <div>
            <label htmlFor={targetId} className="sr-only">
              {kinds.find((k) => k.id === draft.kind)?.label}
            </label>
            {draft.kind === "page" ? (
              <Select
                id={targetId}
                value={draft.pageId}
                onChange={(e) => onChange({ ...draft, pageId: e.target.value })}
                {...describedBy(targetId, error, undefined)}
              >
                {!pages.some((p) => p.id === draft.pageId) && (
                  <option value={draft.pageId}>{t.link.missingPage}</option>
                )}
                {pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ({p.path})
                  </option>
                ))}
              </Select>
            ) : (
              <Input
                id={targetId}
                value={draft.text}
                type={draft.kind === "email" ? "email" : draft.kind === "phone" ? "tel" : "url"}
                placeholder={placeholder[draft.kind]}
                spellCheck={false}
                onChange={(e) => onChange({ ...draft, text: e.target.value })}
                {...describedBy(targetId, error, undefined)}
              />
            )}
          </div>
        )}
      </div>
      {draft && (
        <Checkbox
          label={t.link.newTab}
          checked={draft.newTab}
          onChange={(e) => onChange({ ...draft, newTab: e.target.checked })}
        />
      )}
    </div>
  );
}

export function LinkWidget({ def, value, onChange, label, help, error }: WidgetProps) {
  const { t } = useI18n();
  const labelId = useFieldId();
  const link = isRecord(value) ? (value as Partial<LinkValue>) : undefined;
  const [draft, setDraft] = useState<LinkDraft | null>(() => (link ? draftOf(link) : null));
  const incoming = link ? draftOf(link) : null;
  const incomingKey = incoming ? `${JSON.stringify(targetOf(incoming))}|${incoming.newTab}` : "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the stored link target
  useEffect(() => {
    setDraft((current) => {
      if (!incoming) return null;
      if (!current) return incoming;
      const currentKey = `${JSON.stringify(targetOf(current))}|${current.newTab}`;
      return currentKey === incomingKey ? current : incoming;
    });
  }, [incomingKey]);

  const emit = (next: LinkDraft | null, nextLabel = link?.label ?? "") => {
    setDraft(next);
    if (!next) return onChange(undefined);
    onChange({ ...targetOf(next), label: nextLabel, ...(next.newTab && { newTab: true }) });
  };

  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium">
        {label}
        {def.required && (
          <span aria-hidden="true" className="ml-0.5 text-danger">
            *
          </span>
        )}
      </legend>
      <LinkTargetFields
        draft={draft}
        onChange={(next) => emit(next)}
        allowNone={!def.required}
        error={error}
      />
      {draft && (
        <FieldShell id={labelId} label={t.link.label} className="pt-1">
          <Input
            id={labelId}
            value={link?.label ?? ""}
            maxLength={120}
            onChange={(e) => emit(draft, e.target.value)}
          />
        </FieldShell>
      )}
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
