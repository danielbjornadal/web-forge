import { expect, it } from "vitest";
import { bookingTime } from "./booking-time";

it.each([
  ["2026-06-10T07:00:00Z", { arrivalWindow: true, durationMinutes: 90 }, "09:00–10:30"],
  ["2026-12-10T07:00:00Z", { arrivalWindow: true, endsAt: "2026-12-10T09:00:00Z" }, "08:00–10:00"],
  ["2026-06-10T07:00:00Z", { arrivalWindow: false, durationMinutes: 90 }, "09:00"],
] as const)("shows %s with %j as %s in Oslo", (start, timing, expected) => {
  expect(bookingTime(start, timing)).toBe(expected);
});
