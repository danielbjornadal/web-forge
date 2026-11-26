import {
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  useId,
} from "react";
import { cx } from "./cx";

const control =
  "w-full rounded-md border bg-white px-3 text-sm text-ink placeholder:text-ink-soft/70 disabled:bg-canvas aria-invalid:border-danger";

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(control, "h-10 border-line", className)} {...rest} />;
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(control, "min-h-24 border-line py-2", className)} {...rest} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx(control, "h-10 border-line", className)} {...rest}>
      {children}
    </select>
  );
}

export function Checkbox({
  label,
  className,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return (
    <label className={cx("inline-flex items-center gap-2 text-sm", className)}>
      <input type="checkbox" className="size-4 accent-brand" {...rest} />
      {label}
    </label>
  );
}

export type FieldShellProps = {
  label: ReactNode;
  /** The id of the control, so the label points at it. */
  id: string;
  help?: string;
  error?: string | undefined;
  counter?: ReactNode;
  required?: boolean;
  children: ReactNode;
  className?: string;
};

/** Label, control, one line of help or the error, and an optional counter. */
export function FieldShell({
  label,
  id,
  help,
  error,
  counter,
  required,
  children,
  className,
}: FieldShellProps) {
  return (
    <div className={cx("space-y-1", className)}>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
          {required && (
            <span aria-hidden="true" className="ml-0.5 text-danger">
              *
            </span>
          )}
        </label>
        {counter}
      </div>
      {children}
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

/** Props for a control inside a FieldShell: invalid state and the description it points to. */
export function describedBy(id: string, error: string | undefined, help: string | undefined) {
  return {
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}-error` : help ? `${id}-help` : undefined,
  } as const;
}

export function useFieldId(prefix = "f"): string {
  return `${prefix}${useId().replace(/:/g, "")}`;
}
