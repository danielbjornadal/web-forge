import { type KeyboardEvent, useId, useRef, useState } from "react";
import { cx } from "./cx";
import { Badge } from "./misc";

export type TagInputProps = {
  /** The id of the text field, so a FieldShell label points at it. */
  id: string;
  value: string[];
  onChange: (tags: string[]) => void;
  /** Tags already in use, most used first: suggested while typing and offered under the field. */
  known?: string[];
  maxTags?: number;
  maxLength?: number;
  /** How many of the most used tags are offered under the field. */
  popularCount?: number;
  /** The text typed but not yet a tag, so a form can save it with the tags (see `addTags`). */
  onTextChange?: (text: string) => void;
  labels: {
    placeholder?: string;
    remove: (tag: string) => string;
    suggestions: string;
    popular: string;
  };
};

type TagLimits = { known?: string[]; maxTags?: number; maxLength?: number };

const SUGGESTION_COUNT = 8;
const lower = (text: string) => text.toLocaleLowerCase();

/**
 * The tags with each typed part added: trimmed and cut to `maxLength`, in the spelling of a
 * known tag that differs only by case, without empty parts, repeats or more than `maxTags`.
 */
export function addTags(
  tags: string[],
  parts: string[],
  { known = [], maxTags = 20, maxLength = 40 }: TagLimits = {},
): string[] {
  const next = [...tags];
  const seen = new Set(next.map(lower));
  for (const part of parts) {
    const typed = part.trim().slice(0, maxLength).trim();
    if (!typed || next.length >= maxTags) continue;
    const tag = known.find((k) => lower(k) === lower(typed)) ?? typed;
    if (seen.has(lower(tag))) continue;
    seen.add(lower(tag));
    next.push(tag);
  }
  return next;
}

/**
 * Tags as badges. Enter or a comma turns the typed text into a tag, pasted text is split at
 * commas, and a tag that differs from a known one only by case takes the known spelling.
 */
export function TagInput({
  id,
  value,
  onChange,
  known = [],
  maxTags = 20,
  maxLength = 40,
  popularCount = 8,
  onTextChange,
  labels,
}: TagInputProps) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setTextState] = useState("");
  const setText = (next: string) => {
    setTextState(next);
    onTextChange?.(next);
  };
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const held = new Set(value.map(lower));
  const query = lower(text.trim());
  const matches = query
    ? known
        .filter((tag) => lower(tag).includes(query) && !held.has(lower(tag)))
        .slice(0, SUGGESTION_COUNT)
    : [];
  const showList = open && matches.length > 0;
  const popular = known.filter((tag) => !held.has(lower(tag))).slice(0, popularCount);
  const full = value.length >= maxTags;

  const add = (parts: string[]) => {
    const next = addTags(value, parts, { known, maxTags, maxLength });
    if (next.length !== value.length) onChange(next);
  };

  const commit = (tag: string) => {
    if (full) return;
    add([tag]);
    setText("");
    setActive(-1);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (matches.length === 0) return;
      event.preventDefault();
      setOpen(true);
      const last = matches.length - 1;
      setActive((i) =>
        event.key === "ArrowDown" ? (i >= last ? 0 : i + 1) : i <= 0 ? last : i - 1,
      );
    } else if (event.key === "Enter") {
      const chosen = showList && active >= 0 ? matches[active] : undefined;
      if (!chosen && !text.trim()) return;
      event.preventDefault();
      commit(chosen ?? text);
    } else if (event.key === "Escape" && showList) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setActive(-1);
    } else if (event.key === "Backspace" && text === "" && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <div className="flex min-h-10 w-full flex-wrap items-center gap-1 rounded-md border border-line bg-white px-2 py-1.5 has-[[aria-invalid=true]]:border-danger focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand">
          {value.map((tag) => (
            <Badge key={tag} tone="brand">
              {tag}
              <button
                type="button"
                aria-label={labels.remove(tag)}
                title={labels.remove(tag)}
                onClick={() => {
                  onChange(value.filter((t) => t !== tag));
                  input.current?.focus();
                }}
                className="-mr-1 ml-1 inline-flex size-4 items-center justify-center rounded-full hover:bg-brand/15"
              >
                <span aria-hidden="true">×</span>
              </button>
            </Badge>
          ))}
          <input
            id={id}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={showList}
            aria-controls={listId}
            aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
            aria-invalid={full && text.trim() !== "" ? true : undefined}
            autoComplete="off"
            ref={input}
            value={text}
            placeholder={value.length === 0 ? labels.placeholder : undefined}
            className="h-7 min-w-24 flex-1 bg-transparent px-1 text-sm text-ink outline-none placeholder:text-ink-soft/70"
            onChange={(e) => {
              const parts = full ? [] : e.target.value.split(",");
              const rest = full ? e.target.value : (parts.pop() ?? "");
              if (parts.length > 0) add(parts);
              setText(rest.slice(0, maxLength));
              setOpen(true);
              setActive(-1);
            }}
            onKeyDown={onKeyDown}
            onBlur={() => {
              if (text.trim()) commit(text);
              setOpen(false);
            }}
          />
        </div>
        <div
          id={listId}
          role="listbox"
          aria-label={labels.suggestions}
          hidden={!showList}
          className="absolute top-full right-0 left-0 z-40 mt-1 max-h-60 overflow-y-auto rounded-md border border-line bg-white py-1 shadow-lg"
        >
          {matches.map((tag, index) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the combobox input handles the keys of its options
            <div
              key={tag}
              id={`${listId}-${index}`}
              role="option"
              tabIndex={-1}
              aria-selected={index === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => commit(tag)}
              className={cx(
                "cursor-pointer px-3 py-1.5 text-sm hover:bg-canvas",
                index === active && "bg-brand-soft",
              )}
            >
              {tag}
            </div>
          ))}
        </div>
      </div>
      {popular.length > 0 && !full && (
        <div className="flex flex-wrap items-center gap-1 text-xs text-ink-soft">
          <span id={`${listId}-popular`}>{labels.popular}</span>
          {popular.map((tag) => (
            <button
              key={tag}
              type="button"
              aria-describedby={`${listId}-popular`}
              onClick={() => add([tag])}
              className="rounded-full hover:ring-1 hover:ring-line"
            >
              <Badge>+ {tag}</Badge>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
