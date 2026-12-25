import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import type { BookingView } from "../api/types";
import { catalogues, I18nProvider } from "../i18n";
import { ToastProvider } from "../ui/toast";

/** Renders in English with the providers the screens of a site use. */
export function renderInStudio(children: ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <I18nProvider lang="en">
          <ToastProvider closeLabel={catalogues.en.common.close}>{children}</ToastProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** A visit requested on the website, at `<id> street`, far in the future. */
export const testBooking = (id: string, values: Partial<BookingView> = {}): BookingView => ({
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
  ...values,
});
