import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../../api/endpoints";
import type { BookingView } from "../../api/types";
import { catalogues } from "../../i18n";
import { renderInStudio, testBooking } from "../../test/support";
import { CustomerBookings } from "./customer-bookings";

vi.mock("../../api/endpoints", () => ({ api: { updateBooking: vi.fn() } }));

const t = catalogues.en;
const past = { startsAt: "2020-12-24T14:00:00.000Z", endsAt: "2020-12-24T15:00:00.000Z" };

const requested = testBooking("requested");
const cancelled = testBooking("cancelled", { status: "cancelled" });
const neverClosed = testBooking("never closed", { status: "confirmed", ...past });
const completed = testBooking("completed", { status: "completed", ...past });

/** The booking under the heading, and the buttons beside it. */
const listed = (section: string, booking: BookingView) => {
  const details = within(screen.getByRole("region", { name: section })).getByRole("button", {
    name: new RegExp(booking.address ?? ""),
  });
  return within(details.closest("li") as HTMLElement)
    .getAllByRole("button")
    .filter((button) => button !== details);
};

beforeEach(() => {
  vi.mocked(api.updateBooking).mockReset();
  vi.mocked(api.updateBooking).mockResolvedValue(completed);
  renderInStudio(
    <CustomerBookings
      siteId="site-1"
      bookings={[requested, cancelled, neverClosed, completed]}
      setup={undefined}
    />,
  );
});

const { actions } = t.bookings;
it.each([
  { booking: requested, section: "upcoming", offered: [actions.confirmed, actions.declined] },
  { booking: cancelled, section: "previous", offered: [] },
  { booking: neverClosed, section: "previous", offered: [actions.completed, actions.no_show] },
  { booking: completed, section: "previous", offered: [] },
] as const)("lists the $booking.id one as $section", ({ booking, section, offered }) => {
  expect(listed(t.customers[section], booking).map((b) => b.textContent)).toEqual(offered);
});

it("closes the booking whose button is pressed", async () => {
  const [complete] = listed(t.customers.previous, neverClosed);
  await userEvent.click(complete as HTMLElement);
  expect(vi.mocked(api.updateBooking).mock.calls).toEqual([
    ["site-1", neverClosed.id, { status: "completed" }],
  ]);
});
