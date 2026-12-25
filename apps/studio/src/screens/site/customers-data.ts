import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "../../api/endpoints";
import type { CustomerDetailsInput, CustomerFilter, CustomerOrder } from "../../api/types";
import { todayInNorway } from "./bookings-data";
import { inboxKey } from "./inbox-data";

export const CUSTOMERS_PAGE_SIZE = 25;

/** Every query of a site's customers: the pages of the list, searches and customer cards. */
const customersKey = (siteId: string) => ["customers", siteId] as const;

/** Customers holding a field key, and with `value`, holding it with that value. */
export type FieldFilter = { key: string; value?: string };

/** Which customers the list shows, and in what order. */
export type CustomersView = {
  q: string;
  tag: string | null;
  fieldFilter: FieldFilter | null;
  /** Only those who have booked, but not for this many months. */
  idleMonths: number | null;
  /** Only those to follow up, the soonest first, whatever the order. */
  toFollowUp: boolean;
  order: CustomerOrder;
};

/** The ISO date `months` before `date`, or the last day of that month when it is shorter. */
export function monthsBefore(date: string, months: number): string {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month - months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 - months, Math.min(day, lastDay)))
    .toISOString()
    .slice(0, 10);
}

/** What the API takes to find the customers of a view, for the list and the export. */
export function customerFilter(view: CustomersView): CustomerFilter {
  const { q, tag, fieldFilter, idleMonths, toFollowUp } = view;
  return {
    ...(q.trim() && { q: q.trim() }),
    ...(tag && { tag }),
    ...(fieldFilter && { field: fieldFilter.key }),
    ...(fieldFilter?.value && { fieldValue: fieldFilter.value }),
    ...(idleMonths && { noBookingSince: monthsBefore(todayInNorway(), idleMonths) }),
    ...(toFollowUp && { followUp: "any" }),
  };
}

export function useCustomers(siteId: string, view: CustomersView, page: number) {
  return useQuery({
    queryKey: [...customersKey(siteId), "list", view, page],
    queryFn: () =>
      api.listCustomers(siteId, {
        ...customerFilter(view),
        order: view.order,
        limit: CUSTOMERS_PAGE_SIZE,
        offset: page * CUSTOMERS_PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** How many customers to follow up today or earlier, for the badge in the site's navigation. */
export function useDueFollowUpCount(siteId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...customersKey(siteId), "due"],
    queryFn: () => api.listCustomers(siteId, { followUp: "due", limit: 1 }).then((r) => r.total),
    enabled,
    retry: false,
  });
}

export function useCustomer(siteId: string, customerId: string | null) {
  return useQuery({
    queryKey: [...customersKey(siteId), "card", customerId],
    queryFn: () => api.getCustomer(siteId, customerId ?? ""),
    enabled: customerId !== null,
    retry: false,
  });
}

/** The site's tags, most used first; refreshed with every change of a customer. */
export function useCustomerTags(siteId: string) {
  return useQuery({
    queryKey: [...customersKey(siteId), "tags"],
    queryFn: () => api.listCustomerTags(siteId),
    select: (tags) => tags.map((t) => t.tag),
    retry: false,
  });
}

/** The site's field keys with their values, most used first; refreshed like the tags. */
export function useCustomerFields(siteId: string) {
  return useQuery({
    queryKey: [...customersKey(siteId), "fields"],
    queryFn: () => api.listCustomerFields(siteId),
    select: (fields) => fields.map((f) => ({ key: f.key, values: f.values.map((v) => v.value) })),
    retry: false,
  });
}

/** Changing customers and their notes; each refreshes the list and the card. */
export function useCustomerActions(siteId: string) {
  const queryClient = useQueryClient();
  return useMemo(() => {
    const refresh = () => queryClient.invalidateQueries({ queryKey: customersKey(siteId) });
    const after = async <T>(result: Promise<T>): Promise<T> => {
      const value = await result;
      await refresh();
      return value;
    };
    // Messages show which customer sent them.
    const refreshMessages = () => queryClient.invalidateQueries({ queryKey: inboxKey(siteId) });
    const afterDetails = async <T>(result: Promise<T>): Promise<T> => {
      const value = await after(result);
      await refreshMessages();
      return value;
    };
    return {
      create: (details: CustomerDetailsInput & { name: string }) =>
        afterDetails(api.createCustomer(siteId, details)),
      update: (customerId: string, details: CustomerDetailsInput) =>
        afterDetails(api.updateCustomer(siteId, customerId, details)),
      remove: async (customerId: string) => {
        await api.deleteCustomer(siteId, customerId);
        await refreshMessages();
        await refresh();
        await queryClient.invalidateQueries({ queryKey: ["bookings", siteId] });
      },
      addNote: (customerId: string, body: string) => after(api.addNote(siteId, customerId, body)),
      updateNote: (customerId: string, noteId: string, body: string) =>
        after(api.updateNote(siteId, customerId, noteId, body)),
      removeNote: (customerId: string, noteId: string) =>
        after(api.deleteNote(siteId, customerId, noteId)),
    };
  }, [queryClient, siteId]);
}
