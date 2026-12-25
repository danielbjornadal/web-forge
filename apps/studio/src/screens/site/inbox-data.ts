import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "../../api/endpoints";
import type { SubmissionStatus } from "../../api/types";

export const INBOX_PAGE_SIZE = 25;

const plainAddress = /^[^\s@?&#%<>"'\\/,;:]+@[^\s@?&#%<>"'\\/,;:]+\.[^\s@?&#%<>"'\\/,;:]+$/;

/**
 * A `mailto:` link for a visitor's address, or null when it is not one plain address:
 * anything that could add recipients, headers or a body to the owner's reply is refused.
 */
export function mailtoHref(address: string): string | null {
  const trimmed = address.trim();
  return plainAddress.test(trimmed) ? `mailto:${trimmed}` : null;
}

export type InboxFilter = "all" | SubmissionStatus;

/** Every query of a site's inbox: the pages of the list, the messages and the count of new ones. */
export const inboxKey = (siteId: string) => ["form-submissions", siteId] as const;

/** How many messages of the site are new, for the badge in the site's navigation. */
export function useUnreadCount(siteId: string) {
  return useQuery({
    queryKey: [...inboxKey(siteId), "unread"],
    queryFn: () => api.listSubmissions(siteId, { status: "new", limit: 1 }).then((r) => r.total),
    retry: false,
  });
}

const messageKey = (siteId: string, submissionId: string | null) =>
  [...inboxKey(siteId), "message", submissionId] as const;

/** One message, which the page of the list shown may not have. */
export function useSubmission(siteId: string, submissionId: string | null) {
  return useQuery({
    queryKey: messageKey(siteId, submissionId),
    queryFn: () => api.getSubmission(siteId, submissionId ?? ""),
    enabled: submissionId !== null,
    retry: false,
  });
}

/** One page of the site's messages, newest first; the previous page stays shown while the next loads. */
export function useSubmissions(siteId: string, filter: InboxFilter, page: number) {
  return useQuery({
    queryKey: [...inboxKey(siteId), "list", filter, page],
    queryFn: () =>
      api.listSubmissions(siteId, {
        ...(filter !== "all" && { status: filter }),
        limit: INBOX_PAGE_SIZE,
        offset: page * INBOX_PAGE_SIZE,
      }),
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** Changing and deleting messages; each refreshes the list and the count of new messages. */
export function useSubmissionActions(siteId: string) {
  const queryClient = useQueryClient();
  return useMemo(() => {
    const refresh = () => queryClient.invalidateQueries({ queryKey: inboxKey(siteId) });
    return {
      setStatus: async (submissionId: string, status: SubmissionStatus) => {
        const submission = await api.updateSubmission(siteId, submissionId, status);
        queryClient.setQueryData(messageKey(siteId, submissionId), submission);
        await refresh();
      },
      remove: async (submissionId: string) => {
        await api.deleteSubmission(siteId, submissionId);
        // The deleted message itself may still be shown, and asking for it again would fail.
        await queryClient.invalidateQueries({
          queryKey: inboxKey(siteId),
          predicate: ({ queryKey }) => queryKey[3] !== submissionId,
        });
      },
    };
  }, [queryClient, siteId]);
}
