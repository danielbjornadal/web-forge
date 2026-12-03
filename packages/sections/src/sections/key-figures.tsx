import {
  Container,
  field,
  formatDateTime,
  formatNumber,
  readDataPath,
  Section,
  useRenderContext,
} from "@forge/kit";
import type { SectionProps, SiteLocale } from "@forge/schema";
import { useMessages } from "../messages";
import { headingId, itemKey, SectionIntro } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

type Figure = SectionProps["keyFigures"]["items"][number];

/** A number from a JSON value: a number, or a string holding one, as APIs send large amounts. */
function toNumber(value: unknown): number | undefined {
  if (typeof value === "string" && value.trim() === "") return undefined;
  const number =
    typeof value === "number" || typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(number) ? number : undefined;
}

/** The figure's value as text in its format; undefined when the value does not fit the format. */
function formatFigure(figure: Figure, value: unknown, locale: SiteLocale): string | undefined {
  switch (figure.format) {
    case "text":
      return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
        ? String(value)
        : undefined;
    case "date":
    case "dateTime": {
      if (typeof value !== "string" && typeof value !== "number") return undefined;
      const text = formatDateTime(value, locale, { time: figure.format === "dateTime" });
      return text === String(value) ? undefined : text;
    }
    case "count":
      return Array.isArray(value) ? formatNumber(value.length, locale) : undefined;
    case "number": {
      const number = toNumber(value);
      if (number === undefined) return undefined;
      const scaled = figure.divideBy ? number / figure.divideBy : number;
      return formatNumber(
        scaled,
        locale,
        figure.decimals === undefined ? {} : { decimals: figure.decimals },
      );
    }
  }
}

export function KeyFiguresSection({ id, variant, props }: SectionComponentProps<"keyFigures">) {
  const style = useTemplateStyle();
  const messages = useMessages();
  const { locale, data } = useRenderContext();
  const cards = variant === "cards";

  let updated: string | undefined;
  const figures = props.items.map((figure) => {
    const source =
      data && Object.hasOwn(data, figure.value.source) ? data[figure.value.source] : undefined;
    const value = source ? readDataPath(source.value, figure.value.path) : undefined;
    const text = value === undefined ? undefined : formatFigure(figure, value, locale);
    if (text !== undefined && source && (!updated || source.fetchedAt > updated))
      updated = source.fetchedAt;
    return { figure, text };
  });

  return (
    <Section
      id={id}
      labelledBy={props.heading ? headingId(id) : undefined}
      className={cards ? style.alternate : style.band}
    >
      <Container>
        <SectionIntro sectionId={id} heading={props.heading} intro={props.intro} />
        <dl
          className={cx(
            "grid gap-gutter",
            figures.length > 3 ? "grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3",
            !cards && "text-center",
          )}
        >
          {figures.map(({ figure, text }, index) => (
            <div
              key={itemKey(index, figure.label)}
              className={cx("flex flex-col-reverse gap-1", cards && style.card)}
              {...field(`items.${index}`)}
            >
              <dt className={cx("text-sm", cards ? "text-muted" : "opacity-90")}>{figure.label}</dt>
              <dd className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">
                {text === undefined ? (
                  (figure.fallback ?? "–")
                ) : (
                  <>
                    {figure.prefix && `${figure.prefix}\u00a0`}
                    {text}
                    {figure.suffix && `\u00a0${figure.suffix}`}
                  </>
                )}
              </dd>
            </div>
          ))}
        </dl>
        {props.showUpdated && updated && (
          <p
            className={cx(
              "mt-8 text-sm",
              cards ? "text-muted" : "opacity-90",
              !cards && "text-center",
            )}
          >
            {messages.updated(formatDateTime(updated, locale))}
          </p>
        )}
      </Container>
    </Section>
  );
}
