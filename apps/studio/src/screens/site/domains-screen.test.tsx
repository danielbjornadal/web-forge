import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { api } from "../../api/endpoints";
import type { SiteView } from "../../api/types";
import { catalogues, I18nProvider } from "../../i18n";
import { ToastProvider } from "../../ui/toast";
import { LiveCard } from "./domains-screen";

vi.mock("../../api/endpoints", () => ({ api: { setSiteLive: vi.fn() } }));

const t = catalogues.en;

it("makes a live site private only after asking", async () => {
  const site = { id: "site-1", status: "claimed", liveAt: "2026-12-01T10:00:00Z" } as SiteView;
  vi.mocked(api.setSiteLive).mockResolvedValue({ ...site, liveAt: null });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider lang="en">
        <ToastProvider closeLabel={t.common.close}>
          <LiveCard site={site} />
        </ToastProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );

  await user.click(screen.getByRole("switch", { name: t.domains.live }));
  expect(api.setSiteLive).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: t.domains.goPrivate }));
  await waitFor(() => expect(api.setSiteLive).toHaveBeenCalledWith("site-1", false));
});
