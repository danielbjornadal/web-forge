import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { api } from "../../api/endpoints";
import type { BookingView } from "../../api/types";
import { useBookingActions, useRequestedCount } from "./bookings-data";

vi.mock("../../api/endpoints", () => ({
  api: { listBookings: vi.fn(), updateBooking: vi.fn() },
}));

it("lowers the count of requests once one is confirmed", async () => {
  let requested = 2;
  vi.mocked(api.listBookings).mockImplementation(async () => ({ items: [], total: requested }));
  vi.mocked(api.updateBooking).mockImplementation(async (_siteId, id, change) => {
    requested -= 1;
    return { id, status: change.status } as BookingView;
  });
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => ({ count: useRequestedCount("site-1", true), actions: useBookingActions("site-1") }),
    { wrapper },
  );
  await waitFor(() => expect(result.current.count.data).toBe(2));

  await act(() => result.current.actions.update("booking-1", { status: "confirmed" }));

  await waitFor(() => expect(result.current.count.data).toBe(1));
});
