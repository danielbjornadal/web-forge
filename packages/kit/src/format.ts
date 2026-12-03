import type { SiteLocale, Weekday } from "@forge/schema";

/*
 * Formatters for the site locales, written without `Intl` so they also run where
 * it is missing (the sandbox of custom sections). Dates put the day first and
 * times use the 24-hour clock in every locale.
 */

type Names = { long: readonly string[]; short: readonly string[] };

const weekdayNames: Record<SiteLocale, Names> = {
  "nb-NO": {
    long: ["mandag", "tirsdag", "onsdag", "torsdag", "fredag", "lørdag", "søndag"],
    short: ["man.", "tir.", "ons.", "tor.", "fre.", "lør.", "søn."],
  },
  "nn-NO": {
    long: ["måndag", "tysdag", "onsdag", "torsdag", "fredag", "laurdag", "sundag"],
    short: ["mån.", "tys.", "ons.", "tor.", "fre.", "lau.", "sun."],
  },
  "en-GB": {
    long: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    short: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  },
};

const norwegianMonths: Names = {
  long: [
    "januar",
    "februar",
    "mars",
    "april",
    "mai",
    "juni",
    "juli",
    "august",
    "september",
    "oktober",
    "november",
    "desember",
  ],
  short: [
    "jan.",
    "feb.",
    "mars",
    "apr.",
    "mai",
    "juni",
    "juli",
    "aug.",
    "sep.",
    "okt.",
    "nov.",
    "des.",
  ],
};

const monthNames: Record<SiteLocale, Names> = {
  "nb-NO": norwegianMonths,
  "nn-NO": norwegianMonths,
  "en-GB": {
    long: [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ],
    short: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  },
};

const weekdayOrder: readonly Weekday[] = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];

const pad = (n: number) => String(n).padStart(2, "0");

const isNorwegian = (locale: SiteLocale) => locale !== "en-GB";

/**
 * A time of day as `HH:MM`. Takes `"8:00"`, `"08:00"` or `"24:00"` (closing at
 * midnight, shown as `00:00`); returns the input unchanged when it is no time.
 */
export function formatTime(time: string, _locale?: SiteLocale): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return time;
  const hours = Number(match[1]) % 24;
  return `${pad(hours)}:${match[2]}`;
}

/** An opening interval: `08:00–16:00`. */
export function formatTimeRange(opens: string, closes: string, locale?: SiteLocale): string {
  return `${formatTime(opens, locale)}–${formatTime(closes, locale)}`;
}

export type DateStyle = "numeric" | "long" | "short" | "dayMonth";

function parseIsoDate(date: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** The weekday of an ISO date (`2026-11-26` is a Thursday). */
export function weekdayOf(date: string): Weekday | undefined {
  const parts = parseIsoDate(date);
  if (!parts) return undefined;
  const sundayFirst = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  return weekdayOrder[(sundayFirst + 6) % 7];
}

/**
 * An ISO date (`2026-10-30`) for people:
 * - `numeric`: `30.10.2026` in every locale
 * - `long`: `30. oktober 2026` / `30 October 2026`
 * - `short`: `30. okt. 2026` / `30 Oct 2026`
 * - `dayMonth`: `30. okt.` / `30 Oct`
 *
 * With `weekday`, the long weekday comes first: `fredag 30. oktober 2026`.
 * Returns the input unchanged when it is no ISO date.
 */
export function formatDate(
  date: string,
  locale: SiteLocale,
  options: { style?: DateStyle; weekday?: boolean } = {},
): string {
  const parts = parseIsoDate(date);
  if (!parts) return date;
  const { year, month, day } = parts;
  const style = options.style ?? "numeric";
  const norwegian = isNorwegian(locale);
  let text: string;
  if (style === "numeric") text = `${pad(day)}.${pad(month)}.${year}`;
  else {
    const names = monthNames[locale][style === "long" ? "long" : "short"];
    const name = names[month - 1] ?? "";
    const dayMonth = norwegian ? `${day}. ${name}` : `${day} ${name}`;
    text = style === "dayMonth" ? dayMonth : `${dayMonth} ${year}`;
  }
  if (!options.weekday) return text;
  const weekday = weekdayOf(date);
  return weekday ? `${formatWeekday(weekday, locale)} ${text}` : text;
}

const HOUR_MS = 3_600_000;

/** The last Sunday of a month (1–12) as a day of the month. */
function lastSunday(year: number, month: number): number {
  const lastDay = new Date(Date.UTC(year, month, 0));
  return lastDay.getUTCDate() - lastDay.getUTCDay();
}

/**
 * Norway's offset from UTC at an instant, in milliseconds: CEST (UTC+2) from 01:00 UTC on
 * the last Sunday of March to 01:00 UTC on the last Sunday of October, CET (UTC+1) otherwise.
 */
function osloOffset(ms: number): number {
  const year = new Date(ms).getUTCFullYear();
  const summerStart = Date.UTC(year, 2, lastSunday(year, 3), 1);
  const summerEnd = Date.UTC(year, 9, lastSunday(year, 10), 1);
  return ms >= summerStart && ms < summerEnd ? 2 * HOUR_MS : HOUR_MS;
}

/** Numbers below this are read as seconds since the epoch: as milliseconds they would be before 1973. */
const SECONDS_BELOW = 100_000_000_000;

/**
 * An instant (`2026-10-30T13:30:00Z`, or a number of milliseconds or, below 100 000 000 000,
 * seconds since the epoch, as APIs send Unix time) in Norwegian time:
 * `30.10.2026 kl. 14:30` in Norwegian, `30.10.2026 14:30` in English, with the date in
 * `style` as `formatDate` has it. `time: false` leaves the time out. Returns a string
 * input unchanged when it is no instant.
 */
export function formatDateTime(
  instant: string | number,
  locale: SiteLocale,
  options: { style?: DateStyle; time?: boolean } = {},
): string {
  const ms =
    typeof instant !== "number"
      ? Date.parse(instant)
      : Math.abs(instant) < SECONDS_BELOW
        ? instant * 1000
        : instant;
  if (!Number.isFinite(ms)) return String(instant);
  const local = new Date(ms + osloOffset(ms));
  const isoDate = `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`;
  const date = formatDate(isoDate, locale, { style: options.style ?? "numeric" });
  if (options.time === false) return date;
  const time = `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
  return isNorwegian(locale) ? `${date} kl. ${time}` : `${date} ${time}`;
}

/** A weekday's name: `mandag` / `Monday`, or with `short`: `man.` / `Mon`. Norwegian names are lower case. */
export function formatWeekday(
  day: Weekday,
  locale: SiteLocale,
  style: "long" | "short" = "long",
): string {
  return weekdayNames[locale][style][weekdayOrder.indexOf(day)] ?? day;
}

/** A run of weekdays: `mandag–fredag`, or one name for a single day. */
export function formatWeekdayRange(
  first: Weekday,
  last: Weekday,
  locale: SiteLocale,
  style: "long" | "short" = "long",
): string {
  const from = formatWeekday(first, locale, style);
  return first === last ? from : `${from}–${formatWeekday(last, locale, style)}`;
}

const NBSP = "\u00a0";

/**
 * A number with the locale's separators: `1 234,5` (nb-NO, a no-break space
 * groups thousands) and `1,234.5` (en-GB). `decimals` fixes the fraction digits;
 * without it, up to two are shown and trailing zeros dropped.
 */
export function formatNumber(
  value: number,
  locale: SiteLocale,
  options: { decimals?: number } = {},
): string {
  if (!Number.isFinite(value)) return String(value);
  const norwegian = isNorwegian(locale);
  const decimals = options.decimals;
  const fixed = Math.abs(value).toFixed(decimals ?? 2);
  let [whole = "0", fraction = ""] = fixed.split(".");
  if (decimals === undefined) fraction = fraction.replace(/0+$/, "");
  const group = norwegian ? NBSP : ",";
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  const sign = value < 0 && Number(fixed) !== 0 ? (norwegian ? "−" : "-") : "";
  return `${sign}${grouped}${fraction ? (norwegian ? "," : ".") + fraction : ""}`;
}

const currencySymbols: Record<string, string> = { GBP: "£", EUR: "€", USD: "US$" };

/**
 * An amount of money: `kr 1 234` and `kr 49,50` in Norwegian, `NOK 1,234` in
 * English; `£`, `€` and `US$` go before the amount in English. Whole amounts have
 * no decimals, others two.
 */
export function formatPrice(
  amount: number,
  locale: SiteLocale,
  options: { currency?: string } = {},
): string {
  const currency = (options.currency ?? "NOK").toUpperCase();
  const decimals = Number.isInteger(amount) ? 0 : 2;
  const number = formatNumber(amount, locale, { decimals });
  if (isNorwegian(locale)) {
    if (currency === "NOK") return `kr${NBSP}${number}`;
    return `${number}${NBSP}${currency}`;
  }
  const symbol = currencySymbols[currency];
  return symbol ? `${symbol}${number}` : `${currency}${NBSP}${number}`;
}

/** A file size: `850 kB`, `2,4 MB` (nb-NO) or `2.4 MB` (en-GB). */
export function formatFileSize(bytes: number, locale: SiteLocale): string {
  if (bytes < 1000) return `${formatNumber(bytes, locale)}${NBSP}B`;
  if (bytes < 1_000_000) return `${formatNumber(Math.round(bytes / 1000), locale)}${NBSP}kB`;
  return `${formatNumber(Math.round(bytes / 100_000) / 10, locale)}${NBSP}MB`;
}
