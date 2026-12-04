import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "../../api/endpoints";

export const CUSTOMERS_PAGE_SIZE = 25;

/** Every query of a site's customers: the pages of the list, searches and customer cards. */
const customersKey = (siteId: string) => ["customers", siteId] as const;

export function useCustomers(siteId: string, q: string, page: number) {
  return useQuery({
    queryKey: [...customersKey(siteId), "list", q, page],
    queryFn: () =>
      api.listCustomers(siteId, {
        ...(q.trim() && { q: q.trim() }),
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

type Details = { name?: string; email?: string | null; phone?: string | null; tags?: string[] };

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
    return {
      create: (details: Details & { name: string }) => after(api.createCustomer(siteId, details)),
      update: (customerId: string, details: Details) =>
        after(api.updateCustomer(siteId, customerId, details)),
      remove: async (customerId: string) => {
        await api.deleteCustomer(siteId, customerId);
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
