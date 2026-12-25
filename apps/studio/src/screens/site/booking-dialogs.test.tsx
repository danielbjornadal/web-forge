import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../../api/endpoints";
import type { BookingSetup, BookingView } from "../../api/types";
import { catalogues } from "../../i18n";
import { renderInStudio, testBooking } from "../../test/support";
import { BookingDialog } from "./booking-dialogs";

vi.mock("../../api/endpoints", () => ({
  api: { updateBooking: vi.fn(), askForFeedback: vi.fn(), bookingSlots: vi.fn() },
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

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
/** A site that has asked for feedback since `since`, a day after each booking. */
const askingSince = (since: string) =>
  ({
    settings: { feedbackEnabled: true, feedbackDelayHours: 24 },
    feedbackSince: since,
    services: [],
    employees: [],
  }) as unknown as BookingSetup;

it.each([
  { name: "ended before the site began to ask", endedAgo: 30, since: 20, now: true, later: false },
  { name: "waits for its request", endedAgo: 10, since: 20, now: true, later: true },
  { name: "ended too long ago", endedAgo: 9 * 24, since: 1000, now: true, later: false },
  { name: "is still to come", endedAgo: -5, since: 20, now: false, later: true },
  {
    name: "has been asked about",
    endedAgo: 10,
    since: 20,
    asked: { feedbackSentAt: hoursAgo(1) },
    now: false,
    later: false,
  },
  {
    name: "has a request that could not be delivered",
    endedAgo: 10,
    since: 20,
    asked: {
      feedbackSentAt: hoursAgo(1),
      mailProblems: [{ to: "customer" as const, status: "failed" as const }],
    },
    now: true,
    later: false,
  },
])("offers to ask about a booking that $name now: $now, later: $later", (row) => {
  const booking = testBooking("past", {
    status: "confirmed",
    endsAt: hoursAgo(row.endedAgo),
    ...row.asked,
  });
  open([booking], askingSince(hoursAgo(row.since)));
  const now = screen.queryByRole("button", { name: t.bookings.askFeedbackNow });
  const later = screen.queryByRole("checkbox", { name: t.bookings.askFeedback });
  expect({ now: now !== null, later: later !== null }).toEqual({ now: row.now, later: row.later });
});

it("shows that the customer has been asked once they are, and stays open", async () => {
  const booking = testBooking("past", { status: "confirmed", endsAt: hoursAgo(30) });
  vi.mocked(api.askForFeedback).mockResolvedValue({ ...booking, feedbackSentAt: hoursAgo(0) });
  const { user, onClose } = open([booking], askingSince(hoursAgo(20)));
  await user.click(screen.getByRole("button", { name: t.bookings.askFeedbackNow }));
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: t.bookings.askFeedbackNow })).toBeNull(),
  );
  expect(onClose).not.toHaveBeenCalled();
});

it("stops asking about a booking without closing it or e-mailing the customer", async () => {
  const { user, onClose } = open([first], askingSince(hoursAgo(20)));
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
