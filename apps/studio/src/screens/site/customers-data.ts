import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "../../api/endpoints";
import type { CustomerDetailsInput, CustomerOrder } from "../../api/types";
import { inboxKey } from "./inbox-data";

export const CUSTOMERS_PAGE_SIZE = 25;

/** Every query of a site's customers: the pages of the list, searches and customer cards. */
const customersKey = (siteId: string) => ["customers", siteId] as const;

/** Customers holding a field key, and with `value`, holding it with that value. */
export type FieldFilter = { key: string; value?: string };

export function useCustomers(
  siteId: string,
  q: string,
  page: number,
  fieldFilter: FieldFilter | null,
  order: CustomerOrder,
) {
  return useQuery({
    queryKey: [...customersKey(siteId), "list", q, page, fieldFilter, order],
    queryFn: () =>
      api.listCustomers(siteId, {
        ...(q.trim() && { q: q.trim() }),
        ...(fieldFilter && { field: fieldFilter.key }),
        ...(fieldFilter?.value && { fieldValue: fieldFilter.value }),
        order,
        limit: CUSTOMERS_PAGE_SIZE,
        offset: page * CUSTOMERS_PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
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
