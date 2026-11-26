import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import { useRenderContext } from "./context";
import { Link, type LinkTo } from "./link";

function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

const containerWidths = {
  narrow: "max-w-3xl",
  default: "max-w-6xl",
  wide: "max-w-7xl",
} as const;

export type ContainerProps = HTMLAttributes<HTMLDivElement> & {
  /** `narrow` suits reading text, `wide` full layouts. */
  width?: keyof typeof containerWidths;
};

/** Centres content at a readable width with side padding. */
export function Container({ width = "default", className, ...rest }: ContainerProps) {
  return (
    <div
      {...rest}
      className={cx("mx-auto w-full px-5 sm:px-8", containerWidths[width], className)}
    />
  );
}

export type SectionProps = Omit<HTMLAttributes<HTMLElement>, "id"> & {
  /** The section's id: its anchor (`#home-hero`) and, in preview, `data-section-id`. */
  id: string;
  /** Id of the element naming the section, usually its heading. */
  labelledBy?: string;
  children?: ReactNode;
};

/**
 * The outer element of a section: `<section id>` with vertical spacing from the
 * theme. In preview it carries `data-section-id` for the Studio's click-to-jump.
 */
export function Section({ id, labelledBy, className, children, ...rest }: SectionProps) {
  const { mode } = useRenderContext();
  return (
    <section
      {...rest}
      id={id}
      aria-labelledby={labelledBy}
      data-section-id={mode === "preview" ? id : undefined}
      className={cx("py-section", className)}
    >
      {children}
    </section>
  );
}

export type HeadingProps = HTMLAttributes<HTMLHeadingElement> & {
  level: 1 | 2 | 3 | 4 | 5 | 6;
};

/** A heading of the given level in the theme's heading font. */
export function Heading({ level, className, ...rest }: HeadingProps) {
  const Tag = `h${level}` as const;
  return <Tag {...rest} className={cx("font-heading text-balance", className)} />;
}

const buttonVariants = {
  primary: "bg-primary text-background hover:bg-primary/90",
  secondary: "border-2 border-current text-primary hover:bg-primary/10",
  accent: "bg-accent text-text hover:bg-accent/90",
  light: "bg-background text-primary hover:bg-background/90",
  /** A border in the current text colour, for buttons on coloured blocks and images. */
  outline: "border-2 border-current hover:bg-current/10",
} as const;

export type ButtonVariant = keyof typeof buttonVariants;

const buttonBase =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-theme px-5 py-2.5 font-semibold no-underline transition-colors motion-reduce:transition-none";

export type ButtonProps = {
  variant?: ButtonVariant;
  className?: string;
  /** Defaults to the link's label. */
  children?: ReactNode;
  "data-field"?: string;
} & (
  | { link: LinkTo; type?: never }
  | ({ link?: undefined } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className">)
);

/**
 * A button-styled link when `link` is given, otherwise a `<button>`
 * (`type="button"` unless set).
 */
export function Button(props: ButtonProps) {
  const { variant = "primary", className, children } = props;
  const classes = cx(buttonBase, buttonVariants[variant], className);
  if (props.link) {
    return (
      <Link to={props.link} className={classes} data-field={props["data-field"]}>
        {children}
      </Link>
    );
  }
  const { variant: _variant, className: _className, link: _link, type, ...rest } = props;
  return (
    <button {...rest} type={type ?? "button"} className={classes}>
      {children}
    </button>
  );
}
