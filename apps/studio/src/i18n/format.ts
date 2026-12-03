const zone = "Europe/Oslo";

type Locale = "en-GB" | "nb-NO";

/** `30.10.2026 14:30` in both languages: day before month, 24-hour clock, Norwegian time. */
export function formatDateTime(iso: string, locale: Locale): string {
  const date = new Date(iso);
  const day = new Intl.DateTimeFormat("nb-NO", {
    timeZone: zone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
  const time = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
  return locale === "nb-NO" ? `${day} kl. ${time}` : `${day} ${time}`;
}

/** A calendar date (`2026-12-24`) written out: `Thursday 24 December 2026`, `torsdag 24. desember 2026`. */
export function formatCalendarDate(isoDate: string, locale: Locale): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  return new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

/** `14:30`, in Norwegian time. */
export function formatTime(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

/** `09:00–10:30`, in Norwegian time. */
export function formatTimeRange(startIso: string, endIso: string, locale: Locale): string {
  return `${formatTime(startIso, locale)}–${formatTime(endIso, locale)}`;
}

export function formatBytes(bytes: number, locale: Locale): string {
  const units = ["B", "kB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  const digits = unit === 0 || value >= 10 ? 0 : 1;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${units[unit]}`;
}
