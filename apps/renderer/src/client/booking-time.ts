export const bookingZone = "Europe/Oslo";

const clock = new Intl.DateTimeFormat("nb-NO", {
  timeZone: bookingZone,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Available windows use the service length; booked visits keep their recorded end. */
export function bookingTime(
  startsAt: string,
  timing: { arrivalWindow: boolean } & ({ durationMinutes: number } | { endsAt: string }),
): string {
  const start = Date.parse(startsAt);
  const from = clock.format(start);
  if (!timing.arrivalWindow) return from;
  const end =
    "endsAt" in timing ? Date.parse(timing.endsAt) : start + timing.durationMinutes * 60_000;
  return `${from}–${clock.format(end)}`;
}
