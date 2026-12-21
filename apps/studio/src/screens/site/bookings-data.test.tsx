import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { api } from "../../api/endpoints";
import type { BookingView } from "../../api/types";
import { calendarGroups, useBookingActions, useBookings, useRequestedCount } from "./bookings-data";

vi.mock("../../api/endpoints", () => ({
  api: { listBookings: vi.fn(), updateBooking: vi.fn() },
}));

function queryWrapper() {
  const queryClient = new QueryClient();
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

it("keeps each overlapping visit selectable and the next window separate", () => {
  const visits = [
    { id: "a", startsAt: "09:00", endsAt: "10:00" },
    { id: "b", startsAt: "09:00", endsAt: "10:00" },
    { id: "c", startsAt: "09:30", endsAt: "10:30" },
    { id: "d", startsAt: "10:30", endsAt: "11:30" },
  ];
  expect(calendarGroups(visits).map((group) => group.items.map((item) => item.id))).toEqual([
    ["a", "b", "c"],
    ["d"],
  ]);
});

it("includes visits beyond the first page of a busy day", async () => {
  const visits = [{ id: "a" }, { id: "b" }] as BookingView[];
  vi.mocked(api.listBookings).mockImplementation(async (_, { offset = 0 }) => ({
    items: visits.slice(offset, offset + 1),
    total: visits.length,
  }));
  const { result } = renderHook(() => useBookings("site-1", {}, { allPages: true }), {
    wrapper: queryWrapper(),
  });
  await waitFor(() => expect(result.current.data?.items).toEqual(visits));
});

it("lowers the count of requests once one is confirmed", async () => {
  let requested = 2;
  vi.mocked(api.listBookings).mockImplementation(async () => ({ items: [], total: requested }));
  vi.mocked(api.updateBooking).mockImplementation(async (_siteId, id, change) => {
    requested -= 1;
    return { id, status: change.status } as BookingView;
  });
  const { result } = renderHook(
    () => ({ count: useRequestedCount("site-1", true), actions: useBookingActions("site-1") }),
    { wrapper: queryWrapper() },
  );
  await waitFor(() => expect(result.current.count.data).toBe(2));

  await act(() => result.current.actions.update("booking-1", { status: "confirmed" }));

  await waitFor(() => expect(result.current.count.data).toBe(1));
});
