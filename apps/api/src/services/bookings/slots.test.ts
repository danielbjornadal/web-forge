import type { OpeningHours } from "@forge/schema";
import { expect, it } from "vitest";
import { type BusyTime, freeSlots, type SlotQuery } from "./slots";

const weekdays = (opens: string, closes: string): OpeningHours => ({
  weekly: Object.fromEntries(
    ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((d) => [
      d,
      [{ opens, closes }],
    ]),
  ) as OpeningHours["weekly"],
});

const busy = (employeeId: string | null, from: string, to: string): BusyTime => ({
  employeeId,
  startsAt: new Date(from),
  endsAt: new Date(to),
});

/** Monday 07.12.2026, in winter time (UTC+1): 09:00 in Norway is 08:00 UTC. */
const base: SlotQuery = {
  intervalMinutes: 30,
  minNoticeMinutes: 0,
  horizonDays: 60,
  service: { durationMinutes: 60, bufferMinutes: 0 },
  employees: [{ id: "anna", hours: weekdays("09:00", "11:00") }],
  busy: [],
  now: new Date("2026-12-01T00:00:00Z"),
  from: "2026-12-07",
  to: "2026-12-07",
};

it.each<{ name: string; query: Partial<SlotQuery>; expected: Record<string, string[]> }>([
  {
    name: "every interval step at which the service fits before closing",
    query: {},
    expected: {
      "2026-12-07T08:00:00.000Z": ["anna"],
      "2026-12-07T08:30:00.000Z": ["anna"],
      "2026-12-07T09:00:00.000Z": ["anna"],
    },
  },
  {
    name: "none overlapping a booking",
    query: { busy: [busy("anna", "2026-12-07T09:00:00Z", "2026-12-07T09:30:00Z")] },
    expected: { "2026-12-07T08:00:00.000Z": ["anna"] },
  },
  {
    name: "none whose buffer runs into a booking",
    query: {
      service: { durationMinutes: 30, bufferMinutes: 30 },
      busy: [busy("anna", "2026-12-07T09:30:00Z", "2026-12-07T10:00:00Z")],
    },
    expected: { "2026-12-07T08:00:00.000Z": ["anna"], "2026-12-07T08:30:00.000Z": ["anna"] },
  },
  {
    name: "none in the business's time off",
    query: { busy: [busy(null, "2026-12-07T08:00:00Z", "2026-12-07T09:00:00Z")] },
    expected: { "2026-12-07T09:00:00.000Z": ["anna"] },
  },
  {
    name: "none sooner than the minimum notice",
    query: { now: new Date("2026-12-07T07:00:00Z"), minNoticeMinutes: 90 },
    expected: { "2026-12-07T08:30:00.000Z": ["anna"], "2026-12-07T09:00:00.000Z": ["anna"] },
  },
  {
    name: "none on a day an exception closes",
    query: {
      employees: [
        {
          id: "anna",
          hours: {
            ...weekdays("09:00", "11:00"),
            exceptions: [{ date: "2026-12-07", intervals: [] }],
          },
        },
      ],
    },
    expected: {},
  },
  {
    name: "none beyond the horizon",
    query: { horizonDays: 5 },
    expected: {},
  },
  {
    name: "each time with every employee free then",
    query: {
      employees: [
        { id: "anna", hours: weekdays("09:00", "10:00") },
        { id: "bo", hours: weekdays("09:00", "11:00") },
      ],
      intervalMinutes: 60,
    },
    expected: {
      "2026-12-07T08:00:00.000Z": ["anna", "bo"],
      "2026-12-07T09:00:00.000Z": ["bo"],
    },
  },
  {
    name: "09:00 in Norway on both sides of the change to summer time",
    query: {
      employees: [{ id: "anna", hours: weekdays("09:00", "10:00") }],
      now: new Date("2026-03-01T00:00:00Z"),
      from: "2026-03-28",
      to: "2026-03-29",
    },
    expected: {
      "2026-03-28T08:00:00.000Z": ["anna"],
      "2026-03-29T07:00:00.000Z": ["anna"],
    },
  },
])("offers $name", ({ query, expected }) => {
  const days = freeSlots({ ...base, ...query });
  const offered = Object.fromEntries(
    days.flatMap((d) => d.slots.map((s) => [s.startsAt, s.employeeIds])),
  );
  expect(offered).toEqual(expected);
});
