import { type Weekday, weekdays } from "./site";

/** Opening hours, bookings and time off are in Norwegian time. */
export const bookingZone = "Europe/Oslo";

const DAY_MS = 86_400_000;

const wallClock = new Intl.DateTimeFormat("en-US", {
  timeZone: bookingZone,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** The wall clock in Norway at `instant`, as if it were UTC, in milliseconds. */
function wallTime(instant: number): number {
  const parts = wallClock.formatToParts(new Date(instant));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  );
}

/** `HH:MM` (`24:00` included) as minutes after midnight. */
export function minutesOf(time: string): number {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/**
 * The instant at `minutes` after midnight of `date` (ISO) in Norway. A time that the
 * change to summer time skips counts as the hour after.
 */
export function osloInstant(date: string, minutes: number): Date {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  const wall = Date.UTC(year, month - 1, day) + minutes * 60_000;
  let instant = wall - (wallTime(wall) - wall);
  instant = wall - (wallTime(instant) - instant);
  return new Date(instant);
}

/** The ISO date in Norway at `instant`. */
export function osloDateOf(instant: Date): string {
  return new Date(wallTime(instant.getTime())).toISOString().slice(0, 10);
}

/** Minutes after midnight in Norway at `instant`. */
export function osloMinutesOf(instant: Date): number {
  const wall = new Date(wallTime(instant.getTime()));
  return wall.getUTCHours() * 60 + wall.getUTCMinutes();
}

/** `HH:MM` of minutes after midnight. */
export function clockOf(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** The ISO date `days` after `date`. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Days from `from` to `to`, both ISO dates. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export function weekdayOf(date: string): Weekday {
  const sundayFirst = new Date(`${date}T00:00:00Z`).getUTCDay();
  return weekdays[(sundayFirst + 6) % 7] as Weekday;
}
