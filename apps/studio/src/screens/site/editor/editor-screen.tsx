import type { Section } from "@forge/schema";
import { sectionTypes } from "@forge/schema";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { api } from "../../../api/endpoints";
import type { CollectionView, DraftResult, PageSummary, SiteView } from "../../../api/types";
import { starterValues } from "../../../editor/defaults";
import { type ConflictReport, PageSession, type SaveStatus, type SessionState } from "../../../editor/page-session";
import { SettingsConflict, saveSettingsSection } from "../../../editor/settings-save";
import { hasErrors, serverErrors, validateValues } from "../../../editor/validation";
import { useI18n } from "../../../i18n";
import { Button, IconButton } from "../../../ui/button";
import { cx } from "../../../ui/cx";
import { Dialog } from "../../../ui/dialog";
import { Select } from "../../../ui/field";
import { Icon, Notice, Spinner } from "../../../ui/misc";
import { useToast } from "../../../ui/toast";
import { sectionTypeInfo, useCollections, useDraft, usePages, useSetSite, useSite } from "../data";
import { IssuesList } from "../issues-list";
import { PublishDialog } from "../publish-dialog";
import { PreviewFrame, type Viewport } from "./preview-frame";
import { SectionGallery } from "./section-gallery";
import { SectionList } from "./section-list";
import { SectionPanel } from "./section-panel";

type Selection = { kind: "section"; id: string } | { kind: "header" | "footer" } | null;
type Focus = { path: string; nonce: number } | null;

export function EditorScreen() {
  const { siteId = "", pageId } = useParams();
  const location = useLocation();
  const site = useSite(siteId);
  const pages = usePages(siteId);
  const draft = useDraft(siteId);
  const collections = useCollections(siteId);
  const { t } = useI18n();

  if (site.isError || pages.isError) return <Notice tone="danger" className="m-6">{t.common.loadFailed}</Notice>;
  if (!site.data || !pages.data) return <Spinner label={t.common.loading} className="m-6" />;
  const home = pages.data.find((p) => p.path === "/") ?? pages.data[0];
  if (!pageId) {
    if (!home) return <Notice className="m-6">{t.editor.noPages}</Notice>;
    return <Navigate to={`/sites/${encodeURIComponent(siteId)}/edit/${home.id}${location.search}`} replace />;
  }
  const page = pages.data.find((p) => p.id === pageId);
  if (!page) return <Notice tone="danger" className="m-6">{t.editor.pageMissing}</Notice>;
  return (
    <PageEditor
      key={pageId}
      site={site.data}
      pages={pages.data}
      page={page}
      draft={draft.data}
      collections={collections.data ?? []}
    />
  );
}

const emptyState: SessionState = { page: null, sections: [], errors: {}, status: "loading", savedAt: null };
const noop = () => () => {};

function useSessionState(session: PageSession | null): SessionState {
  return useSyncExternalStore(
    session?.subscribe ?? noop,
    session ? session.getState : () => emptyState,
  );
}

function usePreviewBase(siteId: string): string | null {
  const link = useQuery({
    queryKey: ["preview-link", siteId],
    queryFn: () => api.createPreviewLink(siteId, 3600),
    staleTime: 50 * 60 * 1000,
    refetchInterval: 50 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
  return link.data ? link.data.url.replace(/\/$/, "") : null;
}

/** Edits of the header and footer, saved to the site settings after a pause. */
function useChromeEditor(site: SiteView, onSaved: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const setSite = useSetSite();
  const [edits, setEdits] = useState<{ header?: Section; footer?: Section }>({});
  const [saving, setSaving] = useState(0);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const chain = useRef<Promise<void>>(Promise.resolve());
  const latest = useRef({ site, edits, onSaved, t, toast, setSite });
  latest.current = { site, edits, onSaved, t, toast, setSite };

  const errorsOf = useCallback(
    (section: Section | undefined) => {
      if (!section) return {};
      const info = sectionTypeInfo(section.type, undefined);
      return info ? validateValues(info.fields, section.props, t.errors) : {};
    },
    [t.errors],
  );

  const save = useCallback(
    (key: "header" | "footer") => {
      chain.current = chain.current.then(async () => {
        const { site: base, edits: current } = latest.current;
        const section = current[key];
        if (!section || hasErrors(errorsOf(section))) return;
        setSaving((n) => n + 1);
        try {
          const { site: saved, collisions } = await saveSettingsSection(api, base, key, section);
          latest.current.site = saved;
          latest.current.setSite(saved);
          setEdits((all) => {
            if (all[key] !== section) return all;
            const { [key]: _, ...rest } = all;
            return rest;
          });
          if (collisions.length > 0)
            latest.current.toast.show({ message: latest.current.t.editor.conflictKept, duration: 8000 });
          latest.current.onSaved();
        } catch (error) {
          if (error instanceof SettingsConflict) {
            latest.current.setSite(error.site);
            setEdits(({ [key]: _, ...rest }) => rest);
            latest.current.toast.show({ message: latest.current.t.editor.conflictReloaded, duration: 8000 });
          } else latest.current.toast.show({ tone: "error", message: latest.current.t.editor.saveFailed });
        } finally {
          setSaving((n) => n - 1);
        }
      });
      return chain.current;
    },
    [errorsOf],
  );

  const edit = useCallback(
    (key: "header" | "footer", section: Section) => {
      setEdits((all) => ({ ...all, [key]: section }));
      latest.current.edits = { ...latest.current.edits, [key]: section };
      clearTimeout(timers.current[key]);
      timers.current[key] = setTimeout(() => void save(key), 800);
    },
    [save],
  );

  const flush = useCallback(async () => {
    for (const key of ["header", "footer"] as const) {
      if (timers.current[key]) {
        clearTimeout(timers.current[key]);
        delete timers.current[key];
        await save(key);
      }
    }
    await chain.current;
  }, [save]);

  const pending = Object.keys(edits).length > 0;
  return { edits, edit, flush, errorsOf, busy: saving > 0 || pending };
}

function PageEditor({
  site,
  pages,
  page,
  draft,
  collections,
}: {
  site: SiteView;
  pages: PageSummary[];
  page: PageSummary;
  draft: DraftResult | undefined;
  collections: CollectionView[];
}) {
  const { t, schemaText } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useSearchParams();
  const [selection, setSelection] = useState<Selection>(null);
  const [focus, setFocus] = useState<Focus>(null);
  const [viewport, setViewport] = useState<Viewport>("desktop");
  const [previewVersion, setPreviewVersion] = useState(0);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const previewBase = usePreviewBase(site.id);
  const home = pages.find((p) => p.path === "/");

  const latest = useRef({ draft, t, toast });
  latest.current = { draft, t, toast };

  const afterSave = useCallback(() => {
    setPreviewVersion((v) => v + 1);
    void queryClient.invalidateQueries({ queryKey: ["draft", site.id] });
    void queryClient.invalidateQueries({ queryKey: ["pages", site.id] });
  }, [queryClient, site.id]);

  const [session, setSession] = useState<PageSession | null>(null);
  useEffect(() => {
    const created = new PageSession({
      api,
      siteId: site.id,
      pageId: page.id,
      validate: ({ type, props }) => {
        const info = sectionTypeInfo(type, latest.current.draft?.document);
        return info ? validateValues(info.fields, props, latest.current.t.errors) : {};
      },
      issueErrors: (type, issues, prefix) => {
        const info = sectionTypeInfo(type, latest.current.draft?.document);
        return info ? serverErrors(info.fields, issues, prefix, latest.current.t.errors) : {};
      },
      onSaved: afterSave,
      onConflict: (report: ConflictReport) => {
        const { t: text, toast: show } = latest.current;
        const message =
          report.removed.length > 0
            ? text.editor.conflictRemoved
            : report.collisions.length > 0
              ? text.editor.conflictKept
              : text.editor.conflictMerged;
        show.show({ message, duration: 9000 });
      },
      onError: () => latest.current.toast.show({ tone: "error", message: latest.current.t.editor.saveFailed }),
      onAdded: (tempId, sectionId) =>
        setSelection((current) =>
          current?.kind === "section" && current.id === tempId ? { kind: "section", id: sectionId } : current,
        ),
    });
    setSession(created);
    created.load().catch(() => latest.current.toast.show({ tone: "error", message: latest.current.t.common.loadFailed }));
    return () => {
      void created.close();
    };
  }, [site.id, page.id, afterSave]);

  const state = useSessionState(session);
  const chrome = useChromeEditor(site, afterSave);

  const header = chrome.edits.header ?? site.settings.header;
  const footer = chrome.edits.footer ?? site.settings.footer;

  useEffect(() => {
    const section = search.get("section");
    if (!section || state.status === "loading") return;
    const field = search.get("field");
    if (section === "header" || section === "footer") setSelection({ kind: section });
    else setSelection({ kind: "section", id: section });
    setFocus({ path: field ?? "", nonce: Date.now() });
    setSearch({}, { replace: true });
  }, [search, setSearch, state.status]);

  const selected =
    selection?.kind === "section" ? state.sections.find((s) => s.id === selection.id) : undefined;
  useEffect(() => {
    if (selection?.kind === "section" && state.status !== "loading" && !selected) setSelection(null);
  }, [selection, selected, state.status]);

  const highlight =
    selection?.kind === "section" ? selection.id : selection?.kind === "header" ? (header?.id ?? null) : selection?.kind === "footer" ? (footer?.id ?? null) : null;

  const onPreviewSelect = (sectionId: string, field: string | null) => {
    if (header && sectionId === header.id) setSelection({ kind: "header" });
    else if (footer && sectionId === footer.id) setSelection({ kind: "footer" });
    else if (state.sections.some((s) => s.id === sectionId)) setSelection({ kind: "section", id: sectionId });
    else return;
    setFocus({ path: field ?? "", nonce: Date.now() });
  };

  const labelOf = (type: string) => {
    const info = sectionTypeInfo(type, draft?.document);
    return info ? schemaText(info.label) : type;
  };

  const remove = (id: string) => {
    if (!session) return;
    const index = state.sections.findIndex((s) => s.id === id);
    const removed = session.remove(id);
    if (selection?.kind === "section" && selection.id === id) setSelection(null);
    if (!removed) return;
    toast.show({
      message: t.editor.removed(labelOf(removed.type)),
      action: {
        label: t.common.undo,
        onClick: () =>
          session.add(
            {
              type: removed.type,
              ...(removed.variant !== undefined && { variant: removed.variant }),
              props: removed.props,
            },
            index,
          ),
      },
    });
  };

  const addSection = (type: string) => {
    if (!session) return;
    const info = sectionTypeInfo(type, draft?.document);
    if (!info) return;
    const props = starterValues(info.fields, { label: schemaText, homePageId: home?.id });
    const selectedIndex = selection?.kind === "section" ? state.sections.findIndex((s) => s.id === selection.id) : -1;
    const index = selectedIndex >= 0 ? selectedIndex + 1 : state.sections.length;
    const tempId = session.add({ type, props }, index);
    setSelection({ kind: "section", id: tempId });
    setFocus(null);
  };

  const addChrome = (key: "header" | "footer") => {
    const props = starterValues(sectionTypes[key].fields, { label: schemaText, homePageId: home?.id });
    chrome.edit(key, { id: `${key}-${crypto.randomUUID().slice(0, 8)}`, type: key, props });
  };

  const flushAll = useCallback(async () => {
    await Promise.all([session?.flush(), chrome.flush()]);
  }, [session, chrome.flush]);

  const busy = state.status === "pending" || state.status === "saving" || chrome.busy;
  const issueCount = draft?.issues.length ?? 0;
  const previewUrl = previewBase ? `${previewBase}${page.path}` : null;

  let panel: React.ReactNode;
  if (selection?.kind === "header" || selection?.kind === "footer") {
    const key = selection.kind;
    const section = key === "header" ? header : footer;
    const info = sectionTypeInfo(key, undefined);
    panel =
      section && info ? (
        <SectionPanel
          siteId={site.id}
          section={section}
          info={info}
          errors={chrome.errorsOf(section)}
          focus={focus}
          pages={pages}
          collections={collections}
          title={key === "header" ? t.editor.header : t.editor.footer}
          notice={<p className="text-sm text-ink-soft">{t.editor.chromeNote}</p>}
          onChange={(change) =>
            chrome.edit(key, {
              ...section,
              ...(change.props && { props: change.props }),
              ...(change.variant !== undefined && { variant: change.variant }),
            })
          }
        />
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-ink-soft">{key === "header" ? t.editor.noHeader : t.editor.noFooter}</p>
          <Button variant="primary" onClick={() => addChrome(key)}>
            {key === "header" ? t.editor.addHeader : t.editor.addFooter}
          </Button>
        </div>
      );
  } else if (selected && session) {
    const info = sectionTypeInfo(selected.type, draft?.document);
    panel = info ? (
      <SectionPanel
        siteId={site.id}
        section={selected}
        info={info}
        errors={state.errors[selected.id] ?? {}}
        focus={focus}
        pages={pages}
        collections={collections}
        title={schemaText(info.label)}
        notice={selected.isNew ? <Notice tone="warn">{t.editor.newSectionNote}</Notice> : undefined}
        actions={
          <>
            {!selected.isNew && (
              <IconButton label={t.editor.duplicate(schemaText(info.label))} onClick={() => session.duplicate(selected.id)}>
                <Icon name="copy" />
              </IconButton>
            )}
            <IconButton label={t.editor.remove(schemaText(info.label))} onClick={() => remove(selected.id)}>
              <Icon name="trash" />
            </IconButton>
          </>
        }
        onChange={(change) => session.edit(selected.id, change)}
      />
    ) : (
      <Notice tone="warn">{t.editor.unknownType(selected.type)}</Notice>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-white px-4 py-2">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-ink-soft">{t.editor.page}</span>
          <Select
            value={page.id}
            className="h-9 w-56"
            onChange={(e) => navigate(`/sites/${encodeURIComponent(site.id)}/edit/${e.target.value}`)}
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} ({p.path})
              </option>
            ))}
          </Select>
        </label>
        <div role="group" aria-label={t.editor.viewport} className="inline-flex rounded-md border border-line">
          {(["desktop", "mobile"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={viewport === v}
              aria-label={v === "desktop" ? t.editor.desktop : t.editor.mobile}
              title={v === "desktop" ? t.editor.desktop : t.editor.mobile}
              onClick={() => setViewport(v)}
              className={cx(
                "inline-flex h-9 w-10 items-center justify-center first:rounded-l-md last:rounded-r-md",
                viewport === v ? "bg-brand-soft text-brand" : "text-ink-soft hover:bg-canvas",
              )}
            >
              <Icon name={v} />
            </button>
          ))}
        </div>
        <SaveIndicator status={chrome.busy && state.status === "saved" ? "saving" : state.status} />
        <div className="ml-auto flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setIssuesOpen(true)}
            className={issueCount > 0 ? "text-warn" : "text-ok"}
            icon={<Icon name={issueCount > 0 ? "alert" : "check"} />}
          >
            {issueCount > 0 ? t.issues.count(issueCount) : t.issues.none}
          </Button>
          <Button variant="primary" disabled={busy || state.status === "loading"} onClick={() => setPublishOpen(true)}>
            {t.publish.button}
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <aside className="w-[26rem] shrink-0 overflow-y-auto border-r border-line bg-canvas p-4">
          {selection ? (
            <div className="space-y-4">
              <Button size="sm" variant="ghost" icon={<Icon name="chevronLeft" />} onClick={() => setSelection(null)}>
                {t.editor.allSections}
              </Button>
              {panel}
            </div>
          ) : state.status === "loading" ? (
            <Spinner label={t.common.loading} />
          ) : (
            <SectionList
              sections={state.sections}
              document={draft?.document}
              errors={state.errors}
              hasHeader={Boolean(header)}
              hasFooter={Boolean(footer)}
              onSelect={(id) => {
                setSelection({ kind: "section", id });
                setFocus(null);
              }}
              onSelectChrome={(which) => {
                setSelection({ kind: which });
                setFocus(null);
              }}
              onMove={(id, to) => session?.move(id, to)}
              onDuplicate={(id) => session?.duplicate(id)}
              onRemove={remove}
              onAdd={() => setGalleryOpen(true)}
            />
          )}
        </aside>
        <main className="min-w-0 flex-1 bg-ink/5">
          <PreviewFrame
            url={previewUrl}
            version={previewVersion}
            viewport={viewport}
            highlight={highlight}
            onSelect={onPreviewSelect}
            title={t.editor.previewTitle(page.title)}
          />
        </main>
      </div>
      <SectionGallery
        open={galleryOpen}
        onClose={() => setGalleryOpen(false)}
        document={draft?.document}
        onChoose={(info) => addSection(info.type)}
      />
      <Dialog open={issuesOpen} onClose={() => setIssuesOpen(false)} title={t.issues.title} closeLabel={t.common.close}>
        {issueCount === 0 ? (
          <p className="text-sm text-ink-soft">{t.issues.allGood}</p>
        ) : (
          <IssuesList
            siteId={site.id}
            issues={draft?.issues ?? []}
            document={draft?.document}
            onNavigate={() => setIssuesOpen(false)}
          />
        )}
      </Dialog>
      <PublishDialog site={site} open={publishOpen} onClose={() => setPublishOpen(false)} beforeOpen={flushAll} />
    </div>
  );
}

function SaveIndicator({ status }: { status: SaveStatus }) {
  const { t } = useI18n();
  const text: Record<SaveStatus, string> = {
    loading: t.common.loading,
    saved: t.editor.status.saved,
    pending: t.editor.status.pending,
    saving: t.editor.status.saving,
    invalid: t.editor.status.invalid,
    error: t.editor.status.error,
  };
  const tone =
    status === "invalid" || status === "error" ? "text-danger" : status === "saved" ? "text-ok" : "text-ink-soft";
  return (
    <span role="status" aria-live="polite" className={cx("flex items-center gap-1.5 text-sm", tone)}>
      {status === "saving" ? <Spinner /> : status === "saved" ? <Icon name="check" /> : null}
      {text[status]}
    </span>
  );
}
