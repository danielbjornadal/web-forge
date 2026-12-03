import { createContext, type HTMLAttributes, type ReactNode, use } from "react";
import {
  type CalcOutputSpec,
  type CalcValues,
  calcOutputAttributes,
  calcOutputText,
  MAX_CALC_TERMS,
  parseCalcTerms,
} from "./calc";
import { useRenderContext } from "./context";

function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

const CalcDefaults = createContext<CalcValues>({});

export type CalculatorProps = Omit<HTMLAttributes<HTMLDivElement>, "defaultValue"> & {
  /** The value of each input as the page is served, by name; outputs are rendered with them. */
  defaults?: CalcValues;
  children?: ReactNode;
};

/**
 * A calculator: number inputs (`CalcInput`) and results (`CalcOutput`) inside it. The page
 * is served with the results of `defaults`; the site script computes them again as a
 * visitor changes an input. No code of the section reaches the browser.
 */
export function Calculator({ defaults = {}, children, ...rest }: CalculatorProps) {
  const { locale } = useRenderContext();
  return (
    <CalcDefaults value={defaults}>
      <div {...rest} data-calc="" data-calc-locale={locale}>
        {children}
      </div>
    </CalcDefaults>
  );
}

export type CalcInputProps = {
  /** The name terms refer to it by. */
  name: string;
  label: ReactNode;
  min?: number;
  max?: number;
  step?: number;
  /** Classes of the label, which holds the input. */
  className?: string;
  inputClassName?: string;
};

const inputBase =
  "mt-1 block w-full rounded-theme border border-text/30 bg-background px-3 py-2.5 text-text focus-visible:border-primary";

/** A number input of the calculator around it, inside its label. */
export function CalcInput({
  name,
  label,
  min,
  max,
  step,
  className,
  inputClassName,
}: CalcInputProps) {
  const defaults = use(CalcDefaults);
  const value = Object.hasOwn(defaults, name) ? defaults[name] : undefined;
  return (
    <label className={cx("block font-medium", className)}>
      {label}
      <input
        type="number"
        name={name}
        defaultValue={value}
        min={min}
        max={max}
        step={step ?? "any"}
        inputMode="decimal"
        data-calc-input=""
        className={cx(inputBase, inputClassName)}
      />
    </label>
  );
}

export type CalcOutputProps = CalcOutputSpec & { className?: string };

/**
 * A result of the calculator around it: `base` plus each factor times its inputs. Throws
 * for terms the site script would refuse, so the section's render fails instead of the
 * result standing still in the browser.
 */
export function CalcOutput({ terms, base, decimals, className }: CalcOutputProps) {
  if (!parseCalcTerms(terms))
    throw new Error(
      `CalcOutput takes at most ${MAX_CALC_TERMS} terms, keyed by input names (or names joined by *), with finite factors`,
    );
  const { locale } = useRenderContext();
  const defaults = use(CalcDefaults);
  const spec: CalcOutputSpec = {
    terms,
    ...(base !== undefined && { base }),
    ...(decimals !== undefined && { decimals }),
  };
  return (
    <output {...calcOutputAttributes(spec)} aria-live="polite" className={className}>
      {calcOutputText(spec, defaults, locale)}
    </output>
  );
}
