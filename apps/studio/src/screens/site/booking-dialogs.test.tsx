import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../../api/endpoints";
import type { BookingSetup, BookingView } from "../../api/types";
import { catalogues, I18nProvider } from "../../i18n";
import { ToastProvider } from "../../ui/toast";
import { BookingDialog } from "./booking-dialogs";

vi.mock("../../api/endpoints", () => ({
  api: { updateBooking: vi.fn(), bookingSlots: vi.fn() },
}));

const t = catalogues.en;

const visit = (id: string): BookingView => ({
  id,
  status: "requested",
  source: "website",
  startsAt: "2099-12-24T14:00:00.000Z",
  endsAt: "2099-12-24T15:00:00.000Z",
  busyUntil: "2099-12-24T15:00:00.000Z",
  arrivalWindow: true,
  service: { id: "service-1", name: "Visit" },
  employee: { id: "employee-1", name: "Crew" },
  customer: {
    id: `customer-${id}`,
    name: "Same name",
    email: "same@example.com",
    phone: null,
    feedbackOptOut: false,
  },
  address: `${id} street`,
  comment: null,
  given: { name: null, phone: null },
  consent: null,
  reminderSentAt: null,
  askFeedback: true,
  feedbackSentAt: null,
  feedback: null,
  mailProblems: [],
  createdAt: "2099-12-01T10:00:00.000Z",
  updatedAt: "2099-12-01T10:00:00.000Z",
});
const [first, second] = [visit("first"), visit("second")];

function open(bookings: [BookingView, ...BookingView[]], setup?: BookingSetup) {
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <I18nProvider lang="en">
          <ToastProvider closeLabel={t.common.close}>
            <BookingDialog siteId="site-1" bookings={bookings} setup={setup} onClose={onClose} />
          </ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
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
