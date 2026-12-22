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

const visit = (serviceId: string, from: string, to: string): BusyTime => {
  const period = busy("anna", from, to);
  return { ...period, window: { serviceId, endsAt: period.endsAt } };
};

/** Monday 07.12.2026, in winter time (UTC+1): 09:00 in Norway is 08:00 UTC. */
const base: SlotQuery = {
  intervalMinutes: 30,
  minNoticeMinutes: 0,
  horizonDays: 60,
  service: { id: "visit", arrivalWindowCapacity: null, durationMinutes: 60, bufferMinutes: 0 },
  employees: [{ id: "anna", hours: weekdays("09:00", "11:00") }],
  busy: [],
  now: new Date("2026-12-01T00:00:00Z"),
  from: "2026-12-07",
  to: "2026-12-07",
};

const window = { ...base.service, arrivalWindowCapacity: 1 };
const nine = visit("visit", "2026-12-07T08:00:00Z", "2026-12-07T09:00:00Z");

it.each<{ name: string; query: Partial<SlotQuery>; expected: Record<string, string[]> }>([
  {
    name: "only four whole hours on the one open date",
    query: {
      from: "2026-12-23",
      to: "2026-12-25",
      intervalMinutes: 60,
      service: { ...base.service, arrivalWindowCapacity: 3 },
      employees: [
        {
          id: "team",
          hours: {
            weekly: {},
            exceptions: [{ date: "2026-12-24", intervals: [{ opens: "12:00", closes: "16:00" }] }],
          },
        },
      ],
    },
    expected: {
      "2026-12-24T11:00:00.000Z": ["team"],
      "2026-12-24T12:00:00.000Z": ["team"],
      "2026-12-24T13:00:00.000Z": ["team"],
      "2026-12-24T14:00:00.000Z": ["team"],
    },
  },
  {
    name: "a partly booked window but not a partial overlap or a different service",
    query: {
      service: { ...base.service, arrivalWindowCapacity: 3 },
      busy: [
        visit("visit", "2026-12-07T08:00:00Z", "2026-12-07T09:00:00Z"),
        visit("other", "2026-12-07T09:00:00Z", "2026-12-07T10:00:00Z"),
      ],
    },
    expected: { "2026-12-07T08:00:00.000Z": ["anna"] },
  },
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
    name: "overlapping intervals as one",
    query: {
      intervalMinutes: 60,
      employees: [
        {
          id: "anna",
          hours: {
            weekly: {
              monday: [
                { opens: "09:30", closes: "11:00" },
                { opens: "09:00", closes: "10:30" },
              ],
            },
          },
        },
      ],
    },
    expected: {
      "2026-12-07T08:00:00.000Z": ["anna"],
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
      service: { ...base.service, durationMinutes: 30, bufferMinutes: 30 },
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

it.each<{ name: string; query: Partial<SlotQuery>; full: string[] }>([
  {
    name: "a window whose places are taken, not one that only overlaps it",
    query: { service: window, busy: [nine] },
    full: ["2026-12-07T08:00:00.000Z"],
  },
  {
    name: "no window another employee has a place in",
    query: {
      service: window,
      busy: [nine],
      employees: [...base.employees, { id: "bo", hours: weekdays("09:00", "10:00") }],
    },
    full: [],
  },
  {
    name: "no window closed by time off",
    query: { service: window, busy: [busy(null, "2026-12-07T08:00:00Z", "2026-12-07T09:00:00Z")] },
    full: [],
  },
  {
    name: "no booked appointment",
    query: { busy: [busy("anna", "2026-12-07T08:00:00Z", "2026-12-07T09:00:00Z")] },
    full: [],
  },
])("lists as full $name", ({ query, full }) => {
  expect(freeSlots({ ...base, ...query }).flatMap((d) => d.full)).toEqual(full);
});
