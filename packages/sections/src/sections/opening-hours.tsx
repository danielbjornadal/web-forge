import { Container, field, Heading, Section, useRenderContext, weekdayOf } from "@forge/kit";
import { groupedRows, type HoursRow, upcomingExceptions, weeklyRows } from "../hours";
import { useMessages } from "../messages";
import { headingId, itemKey, PreviewNotice, SectionIntro } from "../parts";
import { cx, useTemplateStyle } from "../style";
import type { SectionComponentProps } from "../types";

/** Whether a row covers today's weekday (in the site's time zone, from the render context). */
function useIsToday(): (row: HoursRow) => boolean {
  const weekday = weekdayOf(useRenderContext().today);
  return (row) => weekday !== undefined && row.weekdays.includes(weekday);
}

function TodayBadge() {
  const messages = useMessages();
  return (
    <span className="ml-2 rounded-theme bg-primary px-2 py-0.5 text-xs font-semibold text-background">
      {messages.today}
    </span>
  );
}

/** The opening hours of the business as a table, with today marked. */
export function HoursTable({ rows, className }: { rows: HoursRow[]; className?: string }) {
  const isTodayRow = useIsToday();
  return (
    <table className={cx("w-full border-collapse text-left", className)}>
      <tbody>
        {rows.map((row, index) => {
          const isToday = isTodayRow(row);
          return (
            <tr
              key={itemKey(index, row.days)}
              className={cx("border-b border-text/10 last:border-0", isToday && "font-bold")}
            >
              <th scope="row" className="py-2.5 pr-6 font-medium first-letter:uppercase">
                {row.days}
                {isToday && <TodayBadge />}
              </th>
              <td className="py-2.5 text-right tabular-nums">{row.hours}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function OpeningHoursSection({ id, variant, props }: SectionComponentProps<"openingHours">) {
  const context = useRenderContext();
  const isTodayRow = useIsToday();
  const messages = useMessages();
  const style = useTemplateStyle();
  const hours = context.site.business?.openingHours;
  const heading = props.heading ?? messages.openingHours;

  let rows: HoursRow[] = [];
  if (props.rows && props.rows.length > 0)
    rows = props.rows.map((row) => ({ days: row.days, hours: row.hours, weekdays: [] }));
  else if (hours)
    rows = (variant === "compact" ? groupedRows : weeklyRows)(
      hours,
      context.locale,
      messages.closed,
    );
  const exceptions =
    props.showExceptions && hours
      ? upcomingExceptions(hours, context.today, context.locale, messages.closed)
      : [];

  if (rows.length === 0 && !props.note)
    return (
      <PreviewNotice>
        {messages.openingHours}: {messages.previewIssue}
      </PreviewNotice>
    );

  return (
    <Section id={id} labelledBy={headingId(id)}>
      <Container width="narrow">
        <SectionIntro
          sectionId={id}
          heading={heading}
          className={cx("mb-8", style.align === "start" && "mx-auto max-w-xl")}
        />
        <div className={cx(style.card, "mx-auto max-w-xl")}>
          {rows.length > 0 && (
            <div {...field("rows")}>
              {variant === "compact" ? (
                <dl className="space-y-2">
                  {rows.map((row, index) => {
                    const isToday = isTodayRow(row);
                    return (
                      <div
                        key={itemKey(index, row.days)}
                        className={cx("flex justify-between gap-6", isToday && "font-bold")}
                      >
                        <dt className="first-letter:uppercase">
                          {row.days}
                          {isToday && <TodayBadge />}
                        </dt>
                        <dd className="text-right font-semibold tabular-nums">{row.hours}</dd>
                      </div>
                    );
                  })}
                </dl>
              ) : (
                <HoursTable rows={rows} />
              )}
            </div>
          )}
          {exceptions.length > 0 && (
            <div className="mt-6" {...field("showExceptions")}>
              <Heading level={3} className="mb-2 text-lg font-semibold">
                {messages.specialHours}
              </Heading>
              <ul className="space-y-1.5">
                {exceptions.map((exception) => (
                  <li key={exception.date} className="flex flex-wrap justify-between gap-x-6">
                    <span className="first-letter:uppercase">
                      <time dateTime={exception.date}>{exception.label}</time>
                      {exception.note && <span className="text-muted"> ({exception.note})</span>}
                    </span>
                    <span className="font-semibold tabular-nums">{exception.hours}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {props.note && (
            <p className="mt-6 whitespace-pre-line text-muted" {...field("note")}>
              {props.note}
            </p>
          )}
        </div>
      </Container>
    </Section>
  );
}
