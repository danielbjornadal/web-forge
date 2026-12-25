import { addDays, osloDateOf, osloInstant } from "@forge/schema";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "../../api/endpoints";
import type {
  BookingBlock,
  BookingEmployeeView,
  BookingSetup,
  BookingStatus,
  BookingView,
  NewBooking,
} from "../../api/types";

/** Every query of a site's bookings and time off, which every change refreshes. */
const bookingsKey = (siteId: string) => ["bookings", siteId] as const;
const setupKey = (siteId: string) => ["booking-setup", siteId] as const;

/** The instants a day in Norway starts and ends. */
export function dayRange(date: string): { from: string; to: string } {
  return {
    from: osloInstant(date, 0).toISOString(),
    to: osloInstant(addDays(date, 1), 0).toISOString(),
  };
}

export const todayInNorway = () => osloDateOf(new Date());

/** One calendar entry per overlapping set of bookings, earliest first for one employee. */
export function calendarGroups<T extends Pick<BookingView, "startsAt" | "endsAt">>(bookings: T[]) {
  const groups: { items: [T, ...T[]]; endsAt: string }[] = [];
  for (const booking of bookings) {
    const group = groups.at(-1);
    if (group && booking.startsAt < group.endsAt) {
      group.items.push(booking);
      if (booking.endsAt > group.endsAt) group.endsAt = booking.endsAt;
    } else {
      groups.push({ items: [booking], endsAt: booking.endsAt });
    }
  }
  return groups;
}

export function useBookingSetup(siteId: string) {
  return useQuery({
    queryKey: setupKey(siteId),
    queryFn: () => api.getBookingSetup(siteId),
    retry: false,
  });
}

/** Bookings starting from `from` until before `to`, with the filters, earliest first. */
export function useBookings(
  siteId: string,
  range: { from?: string; to?: string },
  filter: { status?: BookingStatus[]; employeeId?: string; allPages?: boolean } = {},
) {
  return useQuery({
    queryKey: [...bookingsKey(siteId), "list", range, filter],
    queryFn: async () => {
      const query = {
        ...range,
        ...(filter.status && { status: filter.status.join(",") }),
        ...(filter.employeeId && { employeeId: filter.employeeId }),
        limit: 500,
      };
      const result = await api.listBookings(siteId, query);
      while (filter.allPages && result.items.length < result.total) {
        const page = await api.listBookings(siteId, { ...query, offset: result.items.length });
        if (!page.items.length) break;
        result.items.push(...page.items);
      }
      return result;
    },
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** How many bookings wait for the business to confirm or decline them, for the navigation badge. */
export function useRequestedCount(siteId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...bookingsKey(siteId), "requested"],
    queryFn: () => api.listBookings(siteId, { status: "requested", limit: 1 }).then((r) => r.total),
    enabled,
    retry: false,
  });
}

export function useBlocks(siteId: string, range: { from: string; to: string }) {
  return useQuery({
    queryKey: [...bookingsKey(siteId), "blocks", range],
    queryFn: () => api.listBlocks(siteId, range),
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** The free times of a service from `from` to `to` (ISO dates), for one employee or anyone. */
export function useSlots(
  siteId: string,
  query: {
    serviceId: string;
    employeeId?: string;
    from: string;
    to: string;
    except?: string;
  } | null,
) {
  return useQuery({
    queryKey: [...bookingsKey(siteId), "slots", query],
    queryFn: () => api.bookingSlots(siteId, query as NonNullable<typeof query>),
    enabled: query !== null && query.serviceId !== "",
    retry: false,
  });
}

/** Booking, changing bookings and adding or removing time off; each refreshes the calendar. */
export function useBookingActions(siteId: string) {
  const queryClient = useQueryClient();
  return useMemo(() => {
    const refresh = async () => {
      await queryClient.invalidateQueries({ queryKey: bookingsKey(siteId) });
      await queryClient.invalidateQueries({ queryKey: ["customers", siteId] });
    };
    return {
      create: async (booking: NewBooking): Promise<BookingView> => {
        const created = await api.createBooking(siteId, booking);
        await refresh();
        return created;
      },
      update: async (
        bookingId: string,
        change: {
          status?: BookingStatus;
          startsAt?: string;
          employeeId?: string;
          askFeedback?: boolean;
          notify?: boolean;
        },
      ): Promise<BookingView> => {
        const updated = await api.updateBooking(siteId, bookingId, change);
        await refresh();
        return updated;
      },
      askForFeedback: async (bookingId: string): Promise<BookingView> => {
        const asked = await api.askForFeedback(siteId, bookingId);
        await refresh();
        return asked;
      },
      addBlock: async (block: {
        employeeId: string | null;
        startsAt: string;
        endsAt: string;
        note?: string;
      }): Promise<BookingBlock> => {
        const created = await api.createBlock(siteId, block);
        await refresh();
        return created;
      },
      removeBlock: async (blockId: string) => {
        await api.deleteBlock(siteId, blockId);
        await refresh();
      },
    };
  }, [queryClient, siteId]);
}

/** The employee whose address is the signed-in person's: their own calendar. */
export function ownEmployee(
  employees: BookingEmployeeView[],
  email: string | undefined,
): BookingEmployeeView | undefined {
  const own = email?.toLowerCase();
  return own ? employees.find((e) => e.email === own) : undefined;
}

/** The statuses a booking can change to from its status, as the API allows them. */
const transitions: Record<BookingStatus, BookingStatus[]> = {
  requested: ["confirmed", "declined", "cancelled"],
  confirmed: ["completed", "no_show", "cancelled"],
  completed: ["confirmed"],
  no_show: ["confirmed"],
  declined: [],
  cancelled: [],
};

/** The changes to offer for a booking: completed and no-show only once it has started. */
export function nextStatuses(
  booking: Pick<BookingView, "status" | "startsAt">,
  now: Date,
): BookingStatus[] {
  const started = new Date(booking.startsAt).getTime() <= now.getTime();
  return transitions[booking.status].filter(
    (status) => started || (status !== "completed" && status !== "no_show"),
  );
}

/** Statuses of bookings that hold their time. */
export const holdsTime = (status: BookingStatus) =>
  status === "requested" || status === "confirmed";

/** Whether a booking is still to come or under way. */
export const isUpcoming = (booking: Pick<BookingView, "status" | "endsAt">, now: Date) =>
  holdsTime(booking.status) && new Date(booking.endsAt).getTime() > now.getTime();

/** How long after it was due a feedback request still goes out by itself, as in the API. */
const FEEDBACK_LATE_MS = 7 * 86_400_000;

/**
 * How the customer can be asked for feedback on a booking: `later` by themselves once it has
 * ended, as long as the booking asks for it, and `now` by staff once it has. Neither when the
 * site does not ask, the visit did not happen, or the customer has no address or has been
 * asked. A request that could not be delivered does not count: staff can send another.
 */
export function feedbackChoices(
  booking: BookingView,
  setup: Pick<BookingSetup, "settings" | "feedbackSince"> | undefined,
  now: Date,
): { later: boolean; now: boolean } {
  if (
    !setup?.settings.feedbackEnabled ||
    !setup.feedbackSince ||
    !booking.customer.email ||
    booking.feedback ||
    !["requested", "confirmed", "completed"].includes(booking.status)
  )
    return { later: false, now: false };
  const endsAt = Date.parse(booking.endsAt);
  const dueAt = endsAt + setup.settings.feedbackDelayHours * 3_600_000;
  const over = endsAt <= now.getTime();
  const undelivered = booking.mailProblems.some(
    ({ to, status }) => to === "customer" && status === "failed",
  );
  return {
    later:
      !booking.feedbackSentAt &&
      endsAt > Date.parse(setup.feedbackSince) &&
      dueAt + FEEDBACK_LATE_MS > now.getTime(),
    now: over && booking.status !== "requested" && (!booking.feedbackSentAt || undelivered),
  };
}

/** The changes to offer beside a booking in a list: answering a request, and closing one that has started. */
export const quickStatuses = (
  booking: Pick<BookingView, "status" | "startsAt">,
  now: Date,
): BookingStatus[] =>
  holdsTime(booking.status)
    ? nextStatuses(booking, now).filter((status) => status !== "cancelled")
    : [];
