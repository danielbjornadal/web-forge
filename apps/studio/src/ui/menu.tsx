import { useEffect, useRef, useState } from "react";
import { cx } from "./cx";
import { Icon } from "./misc";

export type MenuItem = { label: string; onSelect: () => void; danger?: boolean };

/** A `⋯` button that opens its items below it; a click outside or Escape closes them. */
export function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex size-8 items-center justify-center rounded-md text-ink-soft hover:bg-ink/5 hover:text-ink"
      >
        <Icon name="more" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute top-9 right-0 z-30 min-w-44 rounded-lg border border-line bg-white p-1 shadow-lg"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className={cx(
                "w-full rounded-md px-2.5 py-1.5 text-left text-sm whitespace-nowrap",
                item.danger ? "text-danger hover:bg-danger-soft" : "hover:bg-canvas",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
