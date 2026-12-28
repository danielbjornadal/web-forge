import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ComponentType, lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Route, Routes } from "react-router";
import { isApiError } from "./api/client";
import { RequireAuth } from "./auth/session";
import { I18nProvider, useI18n } from "./i18n";
import { AttentionScreen } from "./screens/attention";
import { ClaimScreen, InviteScreen, NotFoundScreen, SignInScreen } from "./screens/public";
import { RequireScreen, SiteLayout, SiteStart } from "./screens/site/site-layout";
import { siteScreens } from "./screens/site/site-screens";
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
const FeedbackScreen = screen(() => import("./screens/site/feedback-screen"), "FeedbackScreen");
const DomainsScreen = screen(() => import("./screens/site/domains-screen"), "DomainsScreen");
const BookingsScreen = screen(() => import("./screens/site/bookings-screen"), "BookingsScreen");
const CustomersScreen = screen(() => import("./screens/site/customers-screen"), "CustomersScreen");
const BookingSetupScreen = screen(
  () => import("./screens/site/booking-setup-screen"),
  "BookingSetupScreen",
);
const LanguagesScreen = screen(() => import("./screens/site/languages-screen"), "LanguagesScreen");
const DataSourcesScreen = screen(
  () => import("./screens/site/data-sources-screen"),
  "DataSourcesScreen",
);

/** The screen of `path` of `siteScreens`, for someone whose roles and the site's plan allow it. */
function guarded(path: string, element: ReactNode) {
  const entry = siteScreens.find((s) => s.path === path);
  if (!entry) throw new Error(`No site screen ${path}`);
  return <RequireScreen screen={entry}>{element}</RequireScreen>;
}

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
          <Route path="/claim" element={<ClaimScreen />} />
          <Route path="/claim/:token" element={<ClaimScreen />} />
          <Route path="/invite" element={<InviteScreen />} />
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
            path="/attention"
            element={
              <RequireAuth>
                <AttentionScreen />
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
            <Route index element={<SiteStart />} />
            <Route path="edit" element={guarded("edit", <EditorScreen />)} />
            <Route path="edit/:pageId" element={guarded("edit", <EditorScreen />)} />
            <Route path="pages" element={guarded("pages", <PagesScreen />)} />
            <Route path="media" element={guarded("media", <MediaScreen />)} />
            <Route path="collections" element={guarded("collections", <CollectionsScreen />)} />
            <Route path="data-sources" element={guarded("data-sources", <DataSourcesScreen />)} />
            <Route path="design" element={guarded("design", <DesignScreen />)} />
            <Route path="settings" element={guarded("settings", <SettingsScreen />)} />
            <Route path="languages" element={guarded("languages", <LanguagesScreen />)} />
            <Route path="publish" element={guarded("publish", <PublishScreen />)} />
            <Route path="bookings" element={guarded("bookings", <BookingsScreen />)} />
            <Route path="customers" element={guarded("customers", <CustomersScreen />)} />
            <Route path="feedback" element={guarded("feedback", <FeedbackScreen />)} />
            <Route
              path="booking-setup"
              element={guarded("booking-setup", <BookingSetupScreen />)}
            />
            <Route path="inbox" element={guarded("inbox", <InboxScreen />)} />
            <Route path="members" element={guarded("members", <MembersScreen />)} />
            <Route path="domains" element={guarded("domains", <DomainsScreen />)} />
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
