import { expect, it } from "vitest";
import { monthsBefore } from "./customers-data";

it.each([
  { date: "2026-12-25", months: 3, expected: "2026-09-25" },
  { date: "2027-02-10", months: 6, expected: "2026-08-10" },
  { date: "2027-05-31", months: 3, expected: "2027-02-28" },
  { date: "2028-02-29", months: 12, expected: "2027-02-28" },
])("$months months before $date is $expected", ({ date, months, expected }) => {
  expect(monthsBefore(date, months)).toBe(expected);
});
