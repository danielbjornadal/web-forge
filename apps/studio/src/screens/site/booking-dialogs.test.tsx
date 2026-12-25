import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../../api/endpoints";
import type { BookingSetup, BookingView } from "../../api/types";
import { catalogues } from "../../i18n";
import { renderInStudio, testBooking } from "../../test/support";
import { BookingDialog } from "./booking-dialogs";

vi.mock("../../api/endpoints", () => ({
  api: { updateBooking: vi.fn(), bookingSlots: vi.fn() },
}));

const t = catalogues.en;

const [first, second] = [testBooking("first"), testBooking("second")];

function open(bookings: [BookingView, ...BookingView[]], setup?: BookingSetup) {
  const onClose = vi.fn();
  renderInStudio(
    <BookingDialog siteId="site-1" bookings={bookings} setup={setup} onClose={onClose} />,
  );
  return { user: userEvent.setup(), onClose };
}

const row = (booking: BookingView) =>
  screen.getByRole("button", { name: new RegExp(booking.address ?? "") });
const confirm = () => screen.getByRole("button", { name: t.bookings.actions.confirmed });

beforeEach(() => {
  vi.mocked(api.bookingSlots).mockResolvedValue({ days: [] });
  vi.mocked(api.updateBooking).mockReset();
  vi.mocked(api.updateBooking).mockImplementation(async (_siteId, id, change) => ({
    ...(id === first.id ? first : second),
    ...(change.status && { status: change.status }),
  }));
});

it("changes the booking switched to, without the choices made for the one before", async () => {
  const { user } = open([first, second]);
  await user.click(screen.getByRole("checkbox", { name: t.bookings.notify }));
  await user.click(screen.getByRole("button", { name: t.bookings.move }));

  await user.click(row(second));
  await user.click(confirm());

  expect(vi.mocked(api.updateBooking).mock.calls).toEqual([
    ["site-1", second.id, { status: "confirmed", notify: true }],
  ]);
});

it("stops asking about a booking without closing it or e-mailing the customer", async () => {
  const setup = {
    settings: { feedbackEnabled: true },
    services: [],
    employees: [],
  } as unknown as BookingSetup;
  const { user, onClose } = open([first], setup);
  await user.click(screen.getByRole("checkbox", { name: t.bookings.askFeedback }));
  expect(vi.mocked(api.updateBooking).mock.calls).toEqual([
    ["site-1", first.id, { askFeedback: false }],
  ]);
  expect(onClose).not.toHaveBeenCalled();
});

it("stays open with the new status in the list when there are several, and closes for one", async () => {
  const several = open([first, second]);
  await several.user.click(confirm());
  await waitFor(() => expect(document.activeElement).toBe(row(first)));
  expect(within(row(first)).getByText(t.bookings.statuses.confirmed)).toBeTruthy();
  expect(within(row(second)).getByText(t.bookings.statuses.requested)).toBeTruthy();
  expect(several.onClose).not.toHaveBeenCalled();
  cleanup();

  const single = open([second]);
  await single.user.click(confirm());
  await waitFor(() => expect(single.onClose).toHaveBeenCalledOnce());
});
