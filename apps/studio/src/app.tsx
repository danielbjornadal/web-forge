import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ComponentType, lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { isApiError } from "./api/client";
import { RequireAuth } from "./auth/session";
import { I18nProvider, useI18n } from "./i18n";
import { ClaimScreen, InviteScreen, NotFoundScreen, SignInScreen } from "./screens/public";
import { SiteLayout } from "./screens/site/site-layout";
import { SitesScreen } from "./screens/sites";
import { Spinner } from "./ui/misc";
import { ToastProvider } from "./ui/toast";

const screen = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
  lazy(() => load().then((module) => ({ default: module[name] })));

const EditorScreen = screen(() => import("./screens/site/editor/editor-screen"), "EditorScreen");
const PagesScreen = screen(() => import("./screens/site/pages-screen"), "PagesScreen");
const MediaScreen = screen(() => import("./screens/site/media-screen"), "MediaScreen");
const CollectionsScreen = screen(
  () => import("./screens/site/collections-screen"),
  "CollectionsScreen",
);
const DesignScreen = screen(() => import("./screens/site/design-screen"), "DesignScreen");
const SettingsScreen = screen(() => import("./screens/site/settings-screen"), "SettingsScreen");
const PublishScreen = screen(() => import("./screens/site/publish-screen"), "PublishScreen");
const MembersScreen = screen(() => import("./screens/site/members-screen"), "MembersScreen");
const InboxScreen = screen(() => import("./screens/site/inbox-screen"), "InboxScreen");
const DomainsScreen = screen(() => import("./screens/site/domains-screen"), "DomainsScreen");
const DataSourcesScreen = screen(
  () => import("./screens/site/data-sources-screen"),
  "DataSourcesScreen",
);

function newQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (count, error) => !isApiError(error) && count < 2,
        refetchOnWindowFocus: false,
      },
    },
  });
}

function Shell() {
  const { t, lang } = useI18n();
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <ToastProvider closeLabel={t.common.close}>
      <Suspense fallback={<Spinner label={t.common.loading} className="m-8" />}>
        <Routes>
          <Route path="/sign-in" element={<SignInScreen />} />
          <Route path="/claim/:token" element={<ClaimScreen />} />
          <Route path="/invite/:token" element={<InviteScreen />} />
          <Route
            path="/"
            element={
              <RequireAuth>
                <SitesScreen />
              </RequireAuth>
            }
          />
          <Route
            path="/sites/:siteId"
            element={
              <RequireAuth>
                <SiteLayout />
              </RequireAuth>
            }
          >
            <Route index element={<Navigate to="edit" replace />} />
            <Route path="edit" element={<EditorScreen />} />
            <Route path="edit/:pageId" element={<EditorScreen />} />
            <Route path="pages" element={<PagesScreen />} />
            <Route path="media" element={<MediaScreen />} />
            <Route path="collections" element={<CollectionsScreen />} />
            <Route path="data-sources" element={<DataSourcesScreen />} />
            <Route path="design" element={<DesignScreen />} />
            <Route path="settings" element={<SettingsScreen />} />
            <Route path="publish" element={<PublishScreen />} />
            <Route path="inbox" element={<InboxScreen />} />
            <Route path="members" element={<MembersScreen />} />
            <Route path="domains" element={<DomainsScreen />} />
          </Route>
          <Route path="*" element={<NotFoundScreen />} />
        </Routes>
      </Suspense>
    </ToastProvider>
  );
}

export function App() {
  const [queryClient] = useState(newQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <BrowserRouter>
          <Shell />
        </BrowserRouter>
      </I18nProvider>
    </QueryClientProvider>
  );
}
