import { type ReactNode, type RefObject, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { cx } from "./cx";

export type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  /** Label of the close button. */
  closeLabel: string;
};

const sizes = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl", xl: "max-w-6xl" };

const focusable =
  'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

/** The open modals, the one opened last at the end; only that one answers Tab and Escape. */
const openModals: object[] = [];

/**
 * Makes `panel` modal while `open`: focus moves into its `[data-dialog-body]` and back to
 * where it was on close, Tab stays inside it and Escape calls `onClose`.
 */
function useModal(open: boolean, panel: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    const self = {};
    openModals.push(self);
    const opener = document.activeElement as HTMLElement | null;
    const body = panel.current?.querySelector<HTMLElement>("[data-dialog-body]");
    const first = body?.querySelector<HTMLElement>(focusable) ?? panel.current;
    first?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (openModals.at(-1) !== self) return;
      if (event.key === "Escape") {
        event.stopPropagation();
        close.current();
      }
      if (event.key === "Tab" && panel.current) {
        const items = [...panel.current.querySelectorAll<HTMLElement>(focusable)];
        const head = items[0];
        const tail = items.at(-1);
        if (!head || !tail) return;
        if (event.shiftKey && document.activeElement === head) {
          event.preventDefault();
          tail.focus();
        } else if (!event.shiftKey && document.activeElement === tail) {
          event.preventDefault();
          head.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      openModals.splice(openModals.indexOf(self), 1);
      opener?.focus?.();
    };
  }, [open, panel]);
}

function CloseButton({
  label,
  onClick,
  className,
}: {
  label: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cx(
        "inline-flex size-8 items-center justify-center rounded-md text-ink-soft hover:bg-ink/5",
        className,
      )}
    >
      <span aria-hidden="true" className="text-xl leading-none">
        ×
      </span>
    </button>
  );
}

/** A modal dialog: focus moves in on open and back on close, Escape and the backdrop close it. */
export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  size = "md",
  closeLabel,
}: DialogProps) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  useModal(open, panel, onClose);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/40 p-4 sm:p-10">
      <button
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        className="fixed inset-0 cursor-default"
        onClick={onClose}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx("relative w-full rounded-xl bg-white shadow-xl", sizes[size])}
      >
        <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-3.5">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          <CloseButton label={closeLabel} onClick={onClose} />
        </div>
        <div data-dialog-body className="px-5 py-4">
          {children}
        </div>
        {footer && (
          <div className="flex justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** A modal panel at the left edge, the full height of the window; it behaves as `Dialog`. */
export function Drawer({
  open,
  onClose,
  label,
  closeLabel,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** Accessible name of the panel. */
  label: string;
  closeLabel: string;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useModal(open, panel, onClose);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50">
      <button
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        className="fixed inset-0 cursor-default bg-ink/40"
        onClick={onClose}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="fixed inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl"
      >
        <CloseButton label={closeLabel} onClick={onClose} className="absolute top-2 right-2" />
        <div data-dialog-body className="flex min-h-0 flex-1 flex-col">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}
