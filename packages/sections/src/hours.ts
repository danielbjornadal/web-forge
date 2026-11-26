import { formatDate, formatTimeRange, formatWeekday, formatWeekdayRange } from "@forge/kit";
import { type OpeningHours, type SiteLocale, type Weekday, weekdays } from "@forge/schema";

type Interval = { opens: string; closes: string };

export type HoursRow = { days: string; hours: string; weekdays: Weekday[] };

function intervalsText(
  intervals: readonly Interval[] | undefined,
  locale: SiteLocale,
  closed: string,
) {
  if (!intervals || intervals.length === 0) return closed;
  return intervals.map((i) => formatTimeRange(i.opens, i.closes, locale)).join(", ");
}

/** One row per weekday, Monday first. */
export function weeklyRows(hours: OpeningHours, locale: SiteLocale, closed: string): HoursRow[] {
  return weekdays.map((day) => ({
    days: formatWeekday(day, locale),
    hours: intervalsText(hours.weekly[day], locale, closed),
    weekdays: [day],
  }));
}

/** Consecutive weekdays with the same hours on one row: `mandag–fredag 07:00–17:00`. */
export function groupedRows(hours: OpeningHours, locale: SiteLocale, closed: string): HoursRow[] {
  const rows: { first: Weekday; last: Weekday; hours: string; weekdays: Weekday[] }[] = [];
  for (const day of weekdays) {
    const text = intervalsText(hours.weekly[day], locale, closed);
    const previous = rows.at(-1);
    if (previous && previous.hours === text) {
      previous.last = day;
      previous.weekdays.push(day);
    } else rows.push({ first: day, last: day, hours: text, weekdays: [day] });
  }
  return rows.map((row) => ({
    days: formatWeekdayRange(row.first, row.last, locale),
    hours: row.hours,
    weekdays: row.weekdays,
  }));
}

/** Exceptions from today on, soonest first, at most `limit`. */
export function upcomingExceptions(
  hours: OpeningHours,
  today: string,
  locale: SiteLocale,
  closed: string,
  limit = 6,
): { date: string; label: string; hours: string; note?: string }[] {
  return (hours.exceptions ?? [])
    .filter((exception) => exception.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, limit)
    .map((exception) => ({
      date: exception.date,
      label: formatDate(exception.date, locale, { style: "long", weekday: true }),
      hours: intervalsText(exception.intervals, locale, closed),
      ...(exception.note && { note: exception.note }),
    }));
}
