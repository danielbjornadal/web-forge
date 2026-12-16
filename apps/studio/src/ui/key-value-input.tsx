import { useId } from "react";
import { Button, IconButton } from "./button";
import { Input } from "./field";
import { Icon } from "./misc";

/** `edited` once the user changes the row: only then does it take the known spelling. */
export type FieldRow = { id: string; key: string; value: string; edited?: boolean };

/** Keys already in use with their values, most used first. */
export type KnownFields = { key: string; values: string[] }[];

let rowCount = 0;

export function newFieldRow(key = "", value = ""): FieldRow {
  rowCount += 1;
  return { id: `row-${rowCount}`, key, value };
}

export function fieldRows(fields: Record<string, string>): FieldRow[] {
  return Object.entries(fields).map(([key, value]) => newFieldRow(key, value));
}

const lower = (text: string) => text.toLocaleLowerCase();

/**
 * The fields the rows hold: trimmed, blank rows left out, and in an edited row a key or
 * value that differs from a known one only by case in the known spelling. `invalid` holds
 * the indexes of the rows that block saving: a key without a value or a value without a
 * key, and a key that an earlier row holds.
 */
export function rowsToFields(
  rows: Pick<FieldRow, "key" | "value" | "edited">[],
  known: KnownFields = [],
): { fields: Record<string, string>; invalid: number[] } {
  const entries: [string, string][] = [];
  const invalid: number[] = [];
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    const typedKey = row.key.trim();
    const typedValue = row.value.trim();
    if (!typedKey && !typedValue) return;
    const knownKey = row.edited ? known.find((k) => lower(k.key) === lower(typedKey)) : undefined;
    const key = knownKey?.key ?? typedKey;
    if (!typedKey || !typedValue || seen.has(lower(key))) {
      invalid.push(index);
      return;
    }
    seen.add(lower(key));
    const value = knownKey?.values.find((v) => lower(v) === lower(typedValue)) ?? typedValue;
    entries.push([key, value]);
  });
  return { fields: Object.fromEntries(entries), invalid };
}

export type KeyValueInputProps = {
  /** The id of the first control, so a FieldShell label points at it. */
  id: string;
  rows: FieldRow[];
  onChange: (rows: FieldRow[]) => void;
  /** Suggested while typing: keys the rows lack, and the values of a row's key. */
  known?: KnownFields;
  /** Indexes of the rows to mark invalid. */
  invalid?: number[];
  maxRows?: number;
  labels: { key: string; value: string; remove: (key: string) => string; add: string };
};

/** Rows of a key and a value, each removable, and a button adding a row. */
export function KeyValueInput({
  id,
  rows,
  onChange,
  known = [],
  invalid = [],
  maxRows = 30,
  labels,
}: KeyValueInputProps) {
  const listId = useId();
  const update = (rowId: string, patch: Partial<FieldRow>) =>
    onChange(rows.map((row) => (row.id === rowId ? { ...row, ...patch, edited: true } : row)));
  return (
    <div className="space-y-2">
      {rows.map((row, index) => {
        const others = new Set(rows.filter((r) => r.id !== row.id).map((r) => lower(r.key.trim())));
        const keys = known.filter((k) => !others.has(lower(k.key)));
        const values = known.find((k) => lower(k.key) === lower(row.key.trim()))?.values ?? [];
        const bad = invalid.includes(index) ? true : undefined;
        return (
          <div key={row.id} className="flex items-center gap-2">
            <Input
              id={index === 0 ? id : undefined}
              aria-label={labels.key}
              aria-invalid={bad}
              list={`${listId}-${row.id}-keys`}
              value={row.key}
              maxLength={40}
              className="min-w-0 flex-1"
              onChange={(e) => update(row.id, { key: e.target.value })}
            />
            <datalist id={`${listId}-${row.id}-keys`}>
              {keys.map((k) => (
                <option key={k.key} value={k.key} />
              ))}
            </datalist>
            <Input
              aria-label={labels.value}
              aria-invalid={bad}
              list={`${listId}-${row.id}-values`}
              value={row.value}
              maxLength={200}
              className="min-w-0 flex-1"
              onChange={(e) => update(row.id, { value: e.target.value })}
            />
            <datalist id={`${listId}-${row.id}-values`}>
              {values.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
            <IconButton
              label={labels.remove(row.key.trim())}
              className="shrink-0 hover:text-danger"
              onClick={() => onChange(rows.filter((r) => r.id !== row.id))}
            >
              <Icon name="trash" />
            </IconButton>
          </div>
        );
      })}
      <Button
        id={rows.length === 0 ? id : undefined}
        size="sm"
        icon={<Icon name="plus" />}
        disabled={rows.length >= maxRows}
        onClick={() => onChange([...rows, newFieldRow()])}
      >
        {labels.add}
      </Button>
    </div>
  );
}
