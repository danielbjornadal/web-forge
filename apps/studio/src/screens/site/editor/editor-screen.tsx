import type { Section } from "@forge/schema";
import { sectionTypes } from "@forge/schema";
import { useQueryClient } from "@tanstack/react-query";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { api } from "../../../api/endpoints";
import type {
  CollectionView,
  DraftResult,
  PageSummary,
  SiteDetails,
  SiteView,
} from "../../../api/types";
import { type ChromeKey, chromeKeys, chromeStore } from "../../../editor/chrome-store";
import { starterValues } from "../../../editor/defaults";
import {
  type ConflictReport,
  PageSession,
  type SaveStatus,
  SessionClosedError,
  type SessionState,
} from "../../../editor/page-session";
import { hasErrors, serverErrors, validateValues } from "../../../editor/validation";
import { useI18n } from "../../../i18n";
import { Button, IconButton } from "../../../ui/button";
import { cx } from "../../../ui/cx";
import { Dialog } from "../../../ui/dialog";
import { Select, useFieldId } from "../../../ui/field";
import { Icon, Notice, Spinner } from "../../../ui/misc";
import { useToast } from "../../../ui/toast";
import {
  sectionTypeInfo,
  useCollections,
  useDraft,
  usePages,
  usePreviewBase,
  useSetSite,
  useSite,
} from "../data";
import { IssuesList } from "../issues-list";
import { PublishDialog } from "../publish-dialog";
import { useSiteMenuButton } from "../site-layout";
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

  if (site.isError || pages.isError)
    return (
      <Notice tone="danger" className="m-6">
        {t.common.loadFailed}
      </Notice>
    );
  if (!site.data || !pages.data) return <Spinner label={t.common.loading} className="m-6" />;
  const home = pages.data.find((p) => p.path === "/") ?? pages.data[0];
  if (!pageId) {
    if (!home) return <Notice className="m-6">{t.editor.noPages}</Notice>;
    return (
      <Navigate
        to={`/sites/${encodeURIComponent(siteId)}/edit/${home.id}${location.search}`}
        replace
      />
    );
  }
  const page = pages.data.find((p) => p.id === pageId);
  if (!page)
    return (
      <Notice tone="danger" className="m-6">
        {t.editor.pageMissing}
      </Notice>
    );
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

const emptyState: SessionState = {
  page: null,
  sections: [],
  errors: {},
  status: "loading",
  savedAt: null,
  loadError: null,
};
const noop = () => () => {};

/** Runs a change to a page session; a session closed meanwhile refuses it, which is ignored. */
function unlessClosed<T>(change: () => T): T | undefined {
  try {
    return change();
  } catch (error) {
    if (error instanceof SessionClosedError) return undefined;
    throw error;
  }
}

function useSessionState(session: PageSession | null): SessionState {
  return useSyncExternalStore(
    session?.subscribe ?? noop,
    session ? session.getState : () => emptyState,
  );
}

/** Edits of the header and footer, kept in the site's chrome store and saved after a pause. */
function useChromeEditor(site: SiteView, onSaved: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const setSite = useSetSite();
  const latest = useRef({ onSaved, t, toast, setSite });
  latest.current = { onSaved, t, toast, setSite };

  const errorsOf = useCallback(
    (section: Section | undefined) => {
      if (!section) return {};
      const info = sectionTypeInfo(section.type, undefined);
      return info ? validateValues(info.fields, section.props, t.errors) : {};
    },
    [t.errors],
  );
  const errorsOfLatest = useRef(errorsOf);
  errorsOfLatest.current = errorsOf;

  const store = useMemo(
    () =>
      chromeStore(site.id, {
        api,
        canSave: (section) => !hasErrors(errorsOfLatest.current(section)),
        setSite: (saved) => latest.current.setSite(saved),
      }),
    [site.id],
  );
  store.observe(site);
  useEffect(
    () =>
      store.listen({
        onSaved: () => latest.current.onSaved(),
        onMerged: () =>
          latest.current.toast.show({
            message: latest.current.t.editor.conflictMerged,
            duration: 9000,
          }),
        onError: () =>
          latest.current.toast.show({
            tone: "error",
            message: latest.current.t.editor.saveFailed,
          }),
      }),
    [store],
  );

  const state = useSyncExternalStore(store.subscribe, store.getState);
  const edit = useCallback((key: ChromeKey, section: Section) => store.edit(key, section), [store]);
  const flush = useCallback(() => store.flush(), [store]);

  return {
    edits: state.edits,
    conflicts: state.conflicts,
    saving: state.saving,
    edit,
    keepMine: (key: ChromeKey) => store.keepMine(key),
    takeTheirs: (key: ChromeKey) => void store.takeTheirs(key),
    flush,
    errorsOf,
    busy: state.busy,
  };
}

function PageEditor({
  site,
  pages,
  page,
  draft,
  collections,
}: {
  site: SiteDetails;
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
  const menuButton = useSiteMenuButton();
  const pagePickerId = useFieldId();
  const home = pages.find((p) => p.path === "/");

  const latest = useRef({ draft, t, toast });
  latest.current = { draft, t, toast };

  const afterSave = useCallback(() => {
    setPreviewVersion((v) => v + 1);
    void queryClient.invalidateQueries({ queryKey: ["draft", site.id] });
    void queryClient.invalidateQueries({ queryKey: ["pages", site.id] });
  }, [queryClient, site.id]);

  const [session, setSession] = useState<PageSession | null>(null);
  const undoToasts = useRef<number[]>([]);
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
      onError: () =>
        latest.current.toast.show({ tone: "error", message: latest.current.t.editor.saveFailed }),
      onAdded: (tempId, sectionId) =>
        setSelection((current) =>
          current?.kind === "section" && current.id === tempId
            ? { kind: "section", id: sectionId }
            : current,
        ),
    });
    setSession(created);
    void created.load();
    return () => {
      void created.close();
      for (const id of undoToasts.current) latest.current.toast.dismiss(id);
      undoToasts.current = [];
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
    if (selection?.kind === "section" && state.status !== "loading" && !selected)
      setSelection(null);
  }, [selection, selected, state.status]);

  const highlight =
    selection?.kind === "section"
      ? selection.id
      : selection?.kind === "header"
        ? (header?.id ?? null)
        : selection?.kind === "footer"
          ? (footer?.id ?? null)
          : null;

  const onPreviewSelect = (sectionId: string, field: string | null) => {
    if (header && sectionId === header.id) setSelection({ kind: "header" });
    else if (footer && sectionId === footer.id) setSelection({ kind: "footer" });
    else if (state.sections.some((s) => s.id === sectionId))
      setSelection({ kind: "section", id: sectionId });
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
    const removal = unlessClosed(() => session.remove(id));
    if (selection?.kind === "section" && selection.id === id) setSelection(null);
    if (!removal) return;
    const { shown } = removal;
    const message = t.editor.removed(labelOf(shown.type));
    const undo = t.common.undo;
    void removal.done.then((removed) => {
      if (!removed || session.isClosed()) return;
      const toastId = toast.show({
        message,
        action: {
          label: undo,
          onClick: () =>
            unlessClosed(() =>
              session.add(
                {
                  type: shown.type,
                  ...(shown.variant !== undefined && { variant: shown.variant }),
                  props: shown.props,
                },
                index,
              ),
            ),
        },
      });
      undoToasts.current.push(toastId);
    });
  };

  const addSection = (type: string) => {
    if (!session) return;
    const info = sectionTypeInfo(type, draft?.document);
    if (!info) return;
    const props = {
      ...starterValues(info.fields, { label: schemaText, homePageId: home?.id }),
      // Its contact details need no plan, only its form does.
      ...(type === "contact" && site.modules.contactForm !== "on" && { showForm: false }),
    };
    const selectedIndex =
      selection?.kind === "section" ? state.sections.findIndex((s) => s.id === selection.id) : -1;
    const index = selectedIndex >= 0 ? selectedIndex + 1 : state.sections.length;
    const tempId = unlessClosed(() => session.add({ type, props }, index));
    if (!tempId) return;
    setSelection({ kind: "section", id: tempId });
    setFocus(null);
  };

  const addChrome = (key: "header" | "footer") => {
    const props = starterValues(sectionTypes[key].fields, {
      label: schemaText,
      homePageId: home?.id,
    });
    chrome.edit(key, { id: `${key}-${crypto.randomUUID().slice(0, 8)}`, type: key, props });
  };

  const flushAll = useCallback(async () => {
    await Promise.all([session?.flush(), chrome.flush()]);
  }, [session, chrome.flush]);

  const busy = state.status === "pending" || state.status === "saving" || chrome.busy;
  const issueCount = draft?.issues.length ?? 0;
  const previewUrl = previewBase ? `${previewBase}${page.path}` : null;

  let panel: ReactNode;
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
          <p className="text-sm text-ink-soft">
            {key === "header" ? t.editor.noHeader : t.editor.noFooter}
          </p>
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
              <IconButton
                label={t.editor.duplicate(schemaText(info.label))}
                onClick={() => unlessClosed(() => session.duplicate(selected.id))}
              >
                <Icon name="copy" />
              </IconButton>
            )}
            <IconButton
              label={t.editor.remove(schemaText(info.label))}
              onClick={() => remove(selected.id)}
            >
              <Icon name="trash" />
            </IconButton>
          </>
        }
        onChange={(change) => unlessClosed(() => session.edit(selected.id, change))}
      />
    ) : (
      <Notice tone="warn">{t.editor.unknownType(selected.type)}</Notice>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line bg-white px-4 py-2">
        {menuButton}
        <div className="flex items-center gap-2 text-sm">
          <label htmlFor={pagePickerId} className="text-ink-soft">
            {t.editor.page}
          </label>
          <Select
            id={pagePickerId}
            value={page.id}
            className="h-9 w-56"
            onChange={(e) =>
              navigate(`/sites/${encodeURIComponent(site.id)}/edit/${e.target.value}`)
            }
          >
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} ({p.path})
              </option>
            ))}
          </Select>
        </div>
        <fieldset className="inline-flex rounded-md border border-line">
          <legend className="sr-only">{t.editor.viewport}</legend>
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
        </fieldset>
        {!state.loadError && (
          <SaveIndicator
            status={chrome.busy && state.status === "saved" ? "saving" : state.status}
          />
        )}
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
          <Button
            variant="primary"
            disabled={busy || state.status === "loading" || state.loadError !== null}
            onClick={() => setPublishOpen(true)}
          >
            {t.publish.button}
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <aside className="w-[26rem] shrink-0 overflow-y-auto border-r border-line bg-canvas p-4">
          {chromeKeys.map(
            (key) =>
              chrome.conflicts[key] && (
                <ChromeConflictNotice
                  key={key}
                  part={key}
                  saving={chrome.saving === key}
                  onKeepMine={() => chrome.keepMine(key)}
                  onUseTheirs={() => chrome.takeTheirs(key)}
                />
              ),
          )}
          {state.status === "error" && state.loadError ? (
            <PageUnavailable
              missing={state.loadError === "not_found"}
              pagesHref={`/sites/${encodeURIComponent(site.id)}/pages`}
              onRetry={() => void session?.load()}
            />
          ) : selection ? (
            <div className="space-y-4">
              <Button
                size="sm"
                variant="ghost"
                icon={<Icon name="chevronLeft" />}
                onClick={() => setSelection(null)}
              >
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
              onMove={(id, to) => unlessClosed(() => session?.move(id, to))}
              onDuplicate={(id) => unlessClosed(() => session?.duplicate(id))}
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
        modules={site.modules}
        onChoose={(info) => addSection(info.type)}
      />
      <Dialog
        open={issuesOpen}
        onClose={() => setIssuesOpen(false)}
        title={t.issues.title}
        closeLabel={t.common.close}
      >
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
      <PublishDialog
        site={site}
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        beforeOpen={flushAll}
      />
    </div>
  );
}

/** Someone else changed the header or footer the owner was editing; the owner chooses. */
function ChromeConflictNotice({
  part,
  saving,
  onKeepMine,
  onUseTheirs,
}: {
  part: ChromeKey;
  /** A save of this section is in flight; the choice waits until it settles. */
  saving: boolean;
  onKeepMine: () => void;
  onUseTheirs: () => void;
}) {
  const { t } = useI18n();
  return (
    <Notice tone="warn" className="mb-4 space-y-3">
      <p>{part === "header" ? t.editor.headerConflict : t.editor.footerConflict}</p>
      <div className="flex gap-2">
        <Button size="sm" disabled={saving} onClick={onKeepMine}>
          {t.editor.keepMine}
        </Button>
        <Button size="sm" variant="ghost" disabled={saving} onClick={onUseTheirs}>
          {t.editor.useTheirs}
        </Button>
      </div>
    </Notice>
  );
}

/** Why the page is not shown, with the way on: the page list, or another try. */
function PageUnavailable({
  missing,
  pagesHref,
  onRetry,
}: {
  missing: boolean;
  pagesHref: string;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-3 rounded-lg border border-line bg-white p-4">
      <p className="text-sm">{missing ? t.editor.pageMissing : t.editor.pageLoadFailed}</p>
      {missing ? (
        <Link to={pagesHref} className="text-sm font-medium text-brand underline">
          {t.editor.openPages}
        </Link>
      ) : (
        <Button size="sm" onClick={onRetry}>
          {t.common.tryAgain}
        </Button>
      )}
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
    status === "invalid" || status === "error"
      ? "text-danger"
      : status === "saved"
        ? "text-ok"
        : "text-ink-soft";
  return (
    <span
      role="status"
      aria-live="polite"
      className={cx("flex items-center gap-1.5 text-sm", tone)}
    >
      {status === "saving" ? <Spinner /> : status === "saved" ? <Icon name="check" /> : null}
      {text[status]}
    </span>
  );
}
