import { useEffect, useState } from "react";
import { useI18n } from "../../i18n";
import { describedBy, FieldShell, Input, Select, Textarea, useFieldId } from "../../ui/field";
import { Switch } from "../../ui/switch";
import { useFieldForm } from "./context";
import type { WidgetProps } from "./fields-form";

export function TextWidget({ def, value, onChange, label, help, error }: WidgetProps<string>) {
  const id = useFieldId();
  if (def.kind !== "text") return null;
  const text = value ?? "";
  const update = (next: string) => onChange(next === "" && !def.required ? undefined : next);
  const counter =
    def.maxLength !== undefined ? (
      <span
        className={`text-xs tabular-nums ${text.length > def.maxLength ? "text-danger" : "text-ink-soft"}`}
      >
        {text.length}/{def.maxLength}
      </span>
    ) : undefined;
  const control = def.multiline ? (
    <Textarea
      id={id}
      value={text}
      rows={3}
      onChange={(e) => update(e.target.value)}
      {...describedBy(id, error, help)}
    />
  ) : (
    <Input
      id={id}
      value={text}
      onChange={(e) => update(e.target.value)}
      {...describedBy(id, error, help)}
    />
  );
  return (
    <FieldShell
      id={id}
      label={label}
      help={help}
      error={error}
      counter={counter}
      required={def.required}
    >
      {control}
    </FieldShell>
  );
}

export function NumberWidget({ def, value, onChange, label, help, error }: WidgetProps<number>) {
  const id = useFieldId();
  const [text, setText] = useState(value === undefined ? "" : String(value));
  useEffect(() => {
    setText((current) =>
      Number(current) === value ? current : value === undefined ? "" : String(value),
    );
  }, [value]);
  if (def.kind !== "number") return null;
  return (
    <FieldShell id={id} label={label} help={help} error={error} required={def.required}>
      <Input
        id={id}
        type="number"
        inputMode={def.integer ? "numeric" : "decimal"}
        step={def.integer ? 1 : "any"}
        min={def.min}
        max={def.max}
        value={text}
        className="w-32"
        onChange={(e) => {
          setText(e.target.value);
          const raw = e.target.value.trim();
          onChange(raw === "" ? undefined : Number(raw.replace(",", ".")));
        }}
        {...describedBy(id, error, help)}
      />
    </FieldShell>
  );
}

export function BooleanWidget({ value, onChange, label, help, error, def }: WidgetProps<boolean>) {
  const id = useFieldId();
  const checked = value ?? (def.default as boolean | undefined) ?? false;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <Switch id={id} checked={checked} onChange={onChange} {...describedBy(id, error, help)} />
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : help ? (
        <p id={`${id}-help`} className="truncate text-xs text-ink-soft" title={help}>
          {help}
        </p>
      ) : null}
    </div>
  );
}

export function SelectWidget({ def, value, onChange, label, help, error }: WidgetProps<string>) {
  const id = useFieldId();
  const { t, schemaText } = useI18n();
  if (def.kind !== "select") return null;
  const current = value ?? (def.default as string | undefined) ?? "";
  return (
    <FieldShell id={id} label={label} help={help} error={error} required={def.required}>
      <Select
        id={id}
        value={current}
        onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
        {...describedBy(id, error, help)}
      >
        {(!def.required || current === "") && <option value="">{t.fields.choose}</option>}
        {def.options.map((option) => (
          <option key={option.value} value={option.value}>
            {schemaText(option.label)}
          </option>
        ))}
      </Select>
    </FieldShell>
  );
}

const hexPattern = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** `#abc` as `#aabbcc`, which a colour input needs. */
export function fullHex(value: string): string {
  if (!hexPattern.test(value)) return "#000000";
  if (value.length === 4) return `#${[...value.slice(1)].map((d) => d + d).join("")}`.toLowerCase();
  return value.toLowerCase();
}

export function ColourInput({
  id,
  value,
  onChange,
  label,
  error,
  help,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  label: string;
  error?: string | undefined;
  help?: string | undefined;
}) {
  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        aria-label={label}
        value={fullHex(value)}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-12 cursor-pointer rounded-md border border-line bg-white p-1"
      />
      <Input
        id={id}
        value={value}
        maxLength={7}
        spellCheck={false}
        className="w-28 font-mono"
        onChange={(e) => onChange(e.target.value.trim())}
        {...describedBy(id, error, help)}
      />
    </div>
  );
}

export function ColourWidget({ def, value, onChange, label, help, error }: WidgetProps<string>) {
  const id = useFieldId();
  return (
    <FieldShell id={id} label={label} help={help} error={error} required={def.required}>
      <ColourInput
        id={id}
        value={value ?? ""}
        label={label}
        error={error}
        help={help}
        onChange={(next) => onChange(next === "" && !def.required ? undefined : next)}
      />
    </FieldShell>
  );
}

export function CollectionRefWidget({
  def,
  value,
  onChange,
  label,
  help,
  error,
}: WidgetProps<string>) {
  const id = useFieldId();
  const { t } = useI18n();
  const { collections } = useFieldForm();
  return (
    <FieldShell id={id} label={label} help={help} error={error} required={def.required}>
      <Select
        id={id}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
        {...describedBy(id, error, help)}
      >
        <option value="">{t.fields.choose}</option>
        {collections.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </Select>
    </FieldShell>
  );
}
