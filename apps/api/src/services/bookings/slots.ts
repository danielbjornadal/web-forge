import type { OpeningHours } from "@forge/schema";
import { addDays, minutesOf, osloDateOf, osloInstant, weekdayOf } from "@forge/schema";

/** A time an employee or the whole business (`employeeId` null) is not free. */
export type BusyTime = {
  employeeId: string | null;
  startsAt: Date;
  /** Includes any buffer. Only a booked arrival window can share its time. */
  endsAt: Date;
  window?: { serviceId: string; endsAt: Date };
};

type WindowService = { id: string | null; arrivalWindowCapacity: number | null };

/** Busy times are scoped to the employee and include business-wide time off. */
export function hasCapacity(
  busy: BusyTime[],
  service: WindowService,
  start: number,
  end: number,
  busyUntil: number,
): boolean {
  let places = service.arrivalWindowCapacity ?? 1;
  for (const b of busy) {
    if (b.startsAt.getTime() >= busyUntil || b.endsAt.getTime() <= start) continue;
    if (
      !b.window ||
      b.window.serviceId !== service.id ||
      b.startsAt.getTime() !== start ||
      b.window.endsAt.getTime() !== end ||
      b.endsAt.getTime() !== busyUntil
    )
      return false;
    if (--places === 0) return false;
  }
  return true;
}

/** Whether a visit of the service is booked in the arrival window that starts at `start`. */
function holdsVisit(busy: BusyTime[], service: WindowService, start: number): boolean {
  return (
    service.arrivalWindowCapacity !== null &&
    busy.some((b) => b.window?.serviceId === service.id && b.startsAt.getTime() === start)
  );
}

export type SlotRules = {
  /** Minutes between the start times offered, counted from the start of each interval. */
  intervalMinutes: number;
  minNoticeMinutes: number;
  horizonDays: number;
};

export type SlotQuery = SlotRules & {
  service: WindowService & { durationMinutes: number; bufferMinutes: number };
  /** The employees who do the service, each with the hours they take bookings, or null for none. */
  employees: { id: string; hours: OpeningHours | null }[];
  busy: BusyTime[];
  now: Date;
  /** ISO dates, both included. */
  from: string;
  to: string;
};

export type DaySlots = {
  date: string;
  /** Start times in order, with the employees free at each. */
  slots: { startsAt: string; employeeIds: string[] }[];
  /** Starts, in order, of the arrival windows visits hold and no employee has a place left in. */
  full: string[];
};

/**
 * The intervals of `date` in minutes of the day, its exception's when it has one, else its
 * weekday's; overlapping ones as one.
 */
function intervalsOn(hours: OpeningHours | null, date: string) {
  if (!hours) return [];
  const exception = hours.exceptions?.find((e) => e.date === date);
  const intervals = (exception ? exception.intervals : (hours.weekly[weekdayOf(date)] ?? []))
    .map(({ opens, closes }) => ({ opens: minutesOf(opens), closes: minutesOf(closes) }))
    .sort((a, b) => a.opens - b.opens);
  const merged: typeof intervals = [];
  for (const interval of intervals) {
    const last = merged.at(-1);
    if (last && interval.opens < last.closes) last.closes = Math.max(last.closes, interval.closes);
    else merged.push(interval);
  }
  return merged;
}

/**
 * The free start times of a service from `from` to `to`. A time is free for an employee
 * when the service fits in one of their intervals that day, it is at least the minimum
 * notice away, its day is within the horizon, and they have capacity for the entire slot.
 * Arrival windows without a place left are listed as full. A window that only time off or
 * another booking overlaps is not offered and not full.
 */
export function freeSlots(query: SlotQuery): DaySlots[] {
  const earliest = query.now.getTime() + query.minNoticeMinutes * 60_000;
  const lastDate = addDays(osloDateOf(query.now), query.horizonDays);
  const durationMs = query.service.durationMinutes * 60_000;
  const busyMs = durationMs + query.service.bufferMinutes * 60_000;
  const busyOf = (employeeId: string) =>
    query.busy.filter((b) => b.employeeId === null || b.employeeId === employeeId);
  const days: DaySlots[] = [];
  for (let date = query.from; date <= query.to && date <= lastDate; date = addDays(date, 1)) {
    const free = new Map<number, string[]>();
    const booked = new Set<number>();
    // Every employee's intervals share the day's minutes; each instant is worked out once.
    const instants = new Map<number, number>();
    const instant = (minute: number) => {
      let at = instants.get(minute);
      if (at === undefined) {
        at = osloInstant(date, minute).getTime();
        instants.set(minute, at);
      }
      return at;
    };
    for (const employee of query.employees) {
      const busy = busyOf(employee.id);
      for (const { opens, closes } of intervalsOn(employee.hours, date)) {
        const opensAt = instant(opens);
        const holdsUntil = instant(closes) + query.service.bufferMinutes * 60_000;
        const near = busy.filter(
          (b) => b.startsAt.getTime() < holdsUntil && b.endsAt.getTime() > opensAt,
        );
        for (
          let minute = opens;
          minute + query.service.durationMinutes <= closes;
          minute += query.intervalMinutes
        ) {
          const start = instant(minute);
          if (start < earliest) continue;
          if (start + durationMs > instant(closes)) continue;
          if (!hasCapacity(near, query.service, start, start + durationMs, start + busyMs)) {
            if (holdsVisit(near, query.service, start)) booked.add(start);
            continue;
          }
          free.set(start, [...(free.get(start) ?? []), employee.id]);
        }
      }
    }
    const slots = [...free.entries()]
      .sort(([a], [b]) => a - b)
      .map(([start, employeeIds]) => ({ startsAt: new Date(start).toISOString(), employeeIds }));
    const full = [...booked]
      .filter((start) => !free.has(start))
      .sort((a, b) => a - b)
      .map((start) => new Date(start).toISOString());
    days.push({ date, slots, full });
  }
  return days;
}
