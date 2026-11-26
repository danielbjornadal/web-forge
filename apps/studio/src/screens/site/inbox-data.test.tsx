import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { api } from "../../api/endpoints";
import type { Submission } from "../../api/types";
import { mailtoHref, useSubmissionActions, useUnreadCount } from "./inbox-data";

vi.mock("../../api/endpoints", () => ({
  api: { listSubmissions: vi.fn(), updateSubmission: vi.fn(), deleteSubmission: vi.fn() },
}));

it("lowers the count of new messages once one is marked read", async () => {
  let unread = 2;
  vi.mocked(api.listSubmissions).mockImplementation(async () => ({ items: [], total: unread }));
  vi.mocked(api.updateSubmission).mockImplementation(async (_siteId, id, status) => {
    unread -= 1;
    return { id, status } as Submission;
  });
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => ({ count: useUnreadCount("site-1"), actions: useSubmissionActions("site-1") }),
    { wrapper },
  );
  await waitFor(() => expect(result.current.count.data).toBe(2));

  await act(() => result.current.actions.setStatus("message-1", "read"));

  await waitFor(() => expect(result.current.count.data).toBe(1));
});

it.each([
  { address: "kari@example.no", href: "mailto:kari@example.no" },
  { address: " kari@example.no ", href: "mailto:kari@example.no" },
  { address: "owner@business.com?bcc=attacker@evil.example", href: null },
  { address: "kari@example.no&subject=Hi", href: null },
  { address: "kari@example.no\r\nBcc: x@evil.example", href: null },
  { address: "a@b.no,c@evil.example", href: null },
  { address: "javascript:alert(1)", href: null },
])("builds a reply link for $address only when it is one plain address", ({ address, href }) => {
  expect(mailtoHref(address)).toBe(href);
});
