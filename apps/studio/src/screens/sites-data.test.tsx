import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { api } from "../api/endpoints";
import type { Me, SiteView } from "../api/types";
import { useSiteList } from "./sites-data";

vi.mock("../api/endpoints", () => ({ api: { listSites: vi.fn() } }));

const member = {
  id: "site-a",
  name: "Bakeri",
  slug: "bakeri",
  roles: ["owner"],
  status: "claimed",
};
const everySite = [
  { id: "site-a", name: "Bakeri", slug: "bakeri", status: "claimed" },
  { id: "site-b", name: "Frisør", slug: "frisor", status: "draft" },
] as SiteView[];

it.each([
  {
    who: "a platform admin",
    isPlatformAdmin: true,
    expected: [
      { id: "site-a", roles: ["owner"] },
      { id: "site-b", roles: null },
    ],
    listCalls: 1,
  },
  {
    who: "a member",
    isPlatformAdmin: false,
    expected: [{ id: "site-a", roles: ["owner"] }],
    listCalls: 0,
  },
])("lists the sites $who may edit", async ({ isPlatformAdmin, expected, listCalls }) => {
  vi.mocked(api.listSites).mockReset().mockResolvedValue(everySite);
  const me = { user: {}, isPlatformAdmin, sites: [member] } as Me;
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useSiteList(me), { wrapper });

  await waitFor(() => expect(result.current.isPending).toBe(false));
  expect(result.current.sites.map(({ id, roles }) => ({ id, roles }))).toEqual(expected);
  expect(api.listSites).toHaveBeenCalledTimes(listCalls);
});
