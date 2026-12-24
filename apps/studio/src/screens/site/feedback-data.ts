import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "../../api/endpoints";
import type { FeedbackStatus } from "../../api/types";

export const FEEDBACK_PAGE_SIZE = 25;

/** Every query of a site's feedback: the pages of the list and the count of waiting comments. */
const feedbackKey = (siteId: string) => ["feedback", siteId] as const;

/** How many comments wait to be published or hidden, for the badge in the site's navigation. */
export function usePendingFeedbackCount(siteId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...feedbackKey(siteId), "pending"],
    queryFn: () => api.listFeedback(siteId, { status: "pending", limit: 1 }).then((r) => r.total),
    enabled,
    retry: false,
  });
}

/** One page of the site's feedback of a status, newest first; the previous page stays shown while the next loads. */
export function useFeedback(siteId: string, status: FeedbackStatus, page: number) {
  return useQuery({
    queryKey: [...feedbackKey(siteId), "list", status, page],
    queryFn: () =>
      api.listFeedback(siteId, {
        status,
        limit: FEEDBACK_PAGE_SIZE,
        offset: page * FEEDBACK_PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** Publishing, hiding and deleting feedback; each refreshes the list, the count and the bookings. */
export function useFeedbackActions(siteId: string) {
  const queryClient = useQueryClient();
  return useMemo(() => {
    const refresh = async () => {
      await queryClient.invalidateQueries({ queryKey: feedbackKey(siteId) });
      await queryClient.invalidateQueries({ queryKey: ["bookings", siteId] });
    };
    return {
      setStatus: async (feedbackId: string, status: "published" | "hidden") => {
        await api.updateFeedback(siteId, feedbackId, status);
        await refresh();
      },
      remove: async (feedbackId: string) => {
        await api.deleteFeedback(siteId, feedbackId);
        await refresh();
      },
    };
  }, [queryClient, siteId]);
}
