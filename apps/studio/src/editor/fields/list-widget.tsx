import type { FieldDef } from "@forge/schema";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { Button, IconButton } from "../../ui/button";
import { cx } from "../../ui/cx";
import { Icon } from "../../ui/misc";
import { moveItem, SortableList } from "../../ui/sortable";
import { emptyItem } from "../defaults";
import { isRecord, pathKey } from "../values";
import { errorsWithin, useFieldForm } from "./context";
import { FieldsForm, FieldWidget, type WidgetProps } from "./fields-form";

const summaryKeys = ["title", "name", "heading", "question", "label", "author", "days", "caption"];

/** A short line that tells list items apart: their first title-like text. */
export function itemSummary(def: FieldDef, item: unknown): string | undefined {
  if (typeof item === "string") return item || undefined;
  if (!isRecord(item)) return undefined;
  if (def.kind === "link" && typeof item.label === "string") return item.label || undefined;
  for (const key of summaryKeys) {
    const value = item[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

let keySeed = 0;
const newKey = () => `item-${++keySeed}`;

export function ListWidget({ def, path, value, onChange, label, help, error }: WidgetProps) {
  const { t, schemaText } = useI18n();
  const { errors, focus } = useFieldForm();
  const items = Array.isArray(value) ? value : [];
  const keys = useRef<string[]>([]);
  if (keys.current.length !== items.length)
    keys.current = items.map((_, i) => keys.current[i] ?? newKey());
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const base = pathKey(path);

  useEffect(() => {
    if (!focus?.path.startsWith(`${base}.`)) return;
    const index = Number(focus.path.slice(base.length + 1).split(".")[0]);
    const key = keys.current[index];
    if (key) setOpen((current) => new Set(current).add(key));
  }, [focus, base]);

  if (def.kind !== "list") return null;
  const itemLabel = schemaText(def.of.label);
  const full = def.maxItems !== undefined && items.length >= def.maxItems;
  const toggle = (key: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const change = (next: unknown[]) =>
    onChange(next.length === 0 && !def.required && def.default === undefined ? undefined : next);

  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 flex w-full items-baseline justify-between text-sm font-medium">
        <span>
          {label}
          {def.required && (
            <span aria-hidden="true" className="ml-0.5 text-danger">
              *
            </span>
          )}
        </span>
        <span className="text-xs font-normal text-ink-soft">
          {def.maxItems !== undefined ? `${items.length}/${def.maxItems}` : items.length}
        </span>
      </legend>
      <SortableList
        items={items}
        getId={(_item, index) => keys.current[index] ?? String(index)}
        className="space-y-2"
        onMove={(from, to) => {
          keys.current = moveItem(keys.current, from, to);
          change(moveItem(items, from, to));
        }}
        renderItem={(item, index, handle) => {
          const key = keys.current[index] ?? String(index);
          const isOpen = open.has(key);
          const itemPath = [...path, index];
          const invalid = Boolean(errorsWithin(errors, pathKey(itemPath)));
          const summary = itemSummary(def.of, item) ?? `${itemLabel} ${index + 1}`;
          return (
            <div
              className={cx(
                "rounded-lg border bg-white",
                invalid ? "border-danger/60" : "border-line",
              )}
            >
              <div className="flex items-center gap-1 px-1.5 py-1">
                {handle(t.fields.dragItem(summary))}
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggle(key)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 py-1 text-left text-sm"
                >
                  <Icon name={isOpen ? "chevronDown" : "chevronRight"} className="text-ink-soft" />
                  <span className="truncate">{summary}</span>
                  {invalid && (
                    <span className="ml-auto shrink-0 text-xs text-danger">
                      {t.fields.needsAttention}
                    </span>
                  )}
                </button>
                <IconButton
                  label={t.fields.removeItem(summary)}
                  onClick={() => {
                    keys.current = keys.current.filter((_, i) => i !== index);
                    change(items.filter((_, i) => i !== index));
                  }}
                >
                  <Icon name="trash" />
                </IconButton>
              </div>
              {isOpen && (
                <div className="border-t border-line p-3">
                  {def.of.kind === "group" ? (
                    <div data-field-path={pathKey(itemPath)}>
                      <FieldsForm
                        fields={def.of.fields}
                        path={itemPath}
                        value={isRecord(item) ? item : {}}
                        onChange={(next) =>
                          change(items.map((existing, i) => (i === index ? next : existing)))
                        }
                      />
                    </div>
                  ) : (
                    <FieldWidget
                      def={{ ...def.of, label: itemLabel }}
                      path={itemPath}
                      value={item}
                      onChange={(next) =>
                        change(items.map((existing, i) => (i === index ? next : existing)))
                      }
                    />
                  )}
                </div>
              )}
            </div>
          );
        }}
      />
      <Button
        size="sm"
        icon={<Icon name="plus" />}
        disabled={full}
        onClick={() => {
          const key = newKey();
          keys.current = [...keys.current, key];
          setOpen((current) => new Set(current).add(key));
          change([...items, emptyItem(def.of)]);
        }}
      >
        {t.fields.addItem(itemLabel)}
      </Button>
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
