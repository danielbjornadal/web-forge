import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { api } from "../api/endpoints";
import type { Me, SiteListItem, SiteRole, SiteStatus } from "../api/types";
import { filterSites, type StatusFilter, siteMenuActions, useSiteList } from "./sites-data";

vi.mock("../api/endpoints", () => ({ api: { listSites: vi.fn() } }));

const site = (
  id: string,
  name: string,
  status: SiteStatus,
  extra: Partial<SiteListItem> = {},
): SiteListItem =>
  ({
    id,
    name,
    slug: id,
    status,
    hostLabel: id,
    primaryDomain: null,
    ...extra,
  }) as SiteListItem;

it("lists the sites the API answers, with the person's roles where they are a member", async () => {
  vi.mocked(api.listSites)
    .mockReset()
    .mockResolvedValue([site("bakeri", "Bakeri", "claimed"), site("frisor", "Frisør", "draft")]);
  const me = {
    user: {},
    isPlatformAdmin: true,
    sites: [{ id: "bakeri", name: "Bakeri", slug: "bakeri", roles: ["owner"], status: "claimed" }],
  } as Me;
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useSiteList(me), { wrapper });

  await waitFor(() => expect(result.current.isPending).toBe(false));
  expect(result.current.sites.map(({ id, roles }) => ({ id, roles }))).toEqual([
    { id: "bakeri", roles: ["owner"] },
    { id: "frisor", roles: null },
  ]);
  expect(api.listSites).toHaveBeenCalledTimes(1);
});

const everySite = [
  site("frisor-bryggen", "Frisør Bryggen", "claimed", { primaryDomain: "frisorbryggen.no" }),
  site("hjornet-bakeri", "Hjørnet Bakeri", "draft", { hostLabel: "hjornet-bakeri-x7k2m9" }),
  site("nilsen-elektro", "Nilsen Elektro", "claimed"),
  site("blomsterbua", "Blomsterbua", "archived"),
];

it.each<{ query: string; status: StatusFilter; shown: string[]; all: number; archived: number }>([
  {
    query: "",
    status: "all",
    shown: ["frisor-bryggen", "hjornet-bakeri", "nilsen-elektro"],
    all: 3,
    archived: 1,
  },
  { query: "", status: "archived", shown: ["blomsterbua"], all: 3, archived: 1 },
  { query: "", status: "draft", shown: ["hjornet-bakeri"], all: 3, archived: 1 },
  { query: "NILSEN", status: "all", shown: ["nilsen-elektro"], all: 1, archived: 0 },
  { query: "frisorbryggen.no", status: "all", shown: ["frisor-bryggen"], all: 1, archived: 0 },
  { query: "x7k2m9", status: "all", shown: ["hjornet-bakeri"], all: 1, archived: 0 },
  { query: "blomster", status: "all", shown: [], all: 0, archived: 1 },
])("filters $query in $status to $shown", ({ query, status, shown, all, archived }) => {
  const result = filterSites(everySite, { query, status });
  expect(result.sites.map((s) => s.id)).toEqual(shown);
  expect(result.counts).toMatchObject({ all, archived });
});

it.each<{ roles: SiteRole[] | null; admin: boolean; status: SiteStatus; actions: string[] }>([
  { roles: ["owner"], admin: false, status: "claimed", actions: ["archive"] },
  { roles: ["owner"], admin: false, status: "archived", actions: ["restore"] },
  { roles: ["editor", "staff"], admin: false, status: "claimed", actions: [] },
  { roles: null, admin: true, status: "draft", actions: ["archive"] },
  { roles: null, admin: true, status: "archived", actions: ["restore", "delete"] },
])(
  "offers $actions to roles $roles (platform admin $admin) on a $status site",
  ({ roles, admin, status, actions }) => {
    expect(siteMenuActions({ roles, status }, admin)).toEqual(actions);
  },
);
