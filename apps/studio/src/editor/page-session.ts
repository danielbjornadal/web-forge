import type { Issue, Section } from "@forge/schema";
import { isApiError } from "../api/client";
import type { NewSection, PageView } from "../api/types";
import type { FieldErrors } from "./validation";
import { deepEqual, rebaseProps } from "./values";

type PageResult = { page: PageView; sectionId: string };

/** The API calls a page session makes; the real ones are in `api/endpoints.ts`. */
export type PageSessionApi = {
  getPage(siteId: string, pageId: string): Promise<PageView>;
  updateSection(
    siteId: string,
    pageId: string,
    sectionId: string,
    input: { revision: number; props?: Record<string, unknown>; variant?: string | null },
  ): Promise<PageResult>;
  addSection(
    siteId: string,
    pageId: string,
    input: { revision: number; index?: number; section: NewSection },
  ): Promise<PageResult>;
  moveSection(
    siteId: string,
    pageId: string,
    sectionId: string,
    revision: number,
    toIndex: number,
  ): Promise<PageResult>;
  duplicateSection(
    siteId: string,
    pageId: string,
    sectionId: string,
    revision: number,
  ): Promise<PageResult>;
  removeSection(
    siteId: string,
    pageId: string,
    sectionId: string,
    revision: number,
  ): Promise<PageResult>;
};

export type SaveStatus = "loading" | "saved" | "pending" | "saving" | "invalid" | "error";

/** A section as the editor shows it: the stored one with the owner's unsaved edits applied. */
export type DisplaySection = Section & { isNew?: boolean; unsaved?: boolean };

export type SessionState = {
  page: PageView | null;
  sections: DisplaySection[];
  errors: Record<string, FieldErrors>;
  status: SaveStatus;
  savedAt: number | null;
  /** The error code when the page could not be loaded (status `error`), such as `not_found`. */
  loadError: string | null;
};

export type ConflictReport = {
  /** Props both the owner and someone else changed; theirs were kept. */
  collisions: { sectionId: string; keys: string[] }[];
  /** Sections the owner was editing that someone else removed. */
  removed: string[];
};

export type PageSessionOptions = {
  api: PageSessionApi;
  siteId: string;
  pageId: string;
  /** Field errors of a section's props, or `{}` when it may be saved. */
  validate: (section: { type: string; props: Record<string, unknown> }) => FieldErrors;
  /** Errors of an `invalid_props` answer, by value path; `prefix` is where the props start. */
  issueErrors: (type: string, issues: Issue[], prefix: (string | number)[]) => FieldErrors;
  debounceMs?: number;
  onSaved?: () => void;
  onConflict?: (report: ConflictReport) => void;
  onError?: (error: unknown) => void;
  /** A new section got its id from the server. */
  onAdded?: (tempId: string, sectionId: string) => void;
};

type LocalEdit = {
  base: Section;
  props: Record<string, unknown>;
  variant: string | undefined;
  version: number;
};

type NewLocal = {
  type: string;
  variant: string | undefined;
  props: Record<string, unknown>;
  index: number;
  version: number;
  adding: boolean;
  /** Set when the owner removed the section while it was being added. */
  discard?: (removed: boolean) => void;
};

/** A removed section as it was shown, and whether the server removed it. */
export type Removal = { shown: DisplaySection; done: Promise<boolean> };

const MAX_ATTEMPTS = 3;
/** How long a new session of a page waits for the previous one to save before it loads. */
const CLOSE_WAIT_MS = 15_000;

/** The close of the last session of each page, so the next one loads what it saved. */
const closing = new Map<string, Promise<void>>();

/** Every session not closed yet, and closed ones until their last save has settled. */
const openSessions = new Set<PageSession>();

/**
 * Saves every open page session and waits for those closing. True when nothing is left
 * unsaved: no edit waiting, failed or invalid, and no new section that could not be added.
 */
export async function flushPageSessions(): Promise<boolean> {
  const sessions = [...openSessions];
  await Promise.all([...sessions.map((session) => session.flush()), ...closing.values()]);
  return sessions.every((session) => {
    const { page, status } = session.getState();
    return page === null || status === "saved";
  });
}

/** Resolves when the last session of every page of the site has saved, or stopped waiting. */
export async function pageSessionsClosed(siteId: string): Promise<void> {
  const prefix = `${siteId}/`;
  await Promise.all([...closing].filter(([key]) => key.startsWith(prefix)).map(([, done]) => done));
}

/** Thrown by a change to a session that was closed; the change is not made. */
export class SessionClosedError extends Error {
  constructor() {
    super("The page session is closed.");
    this.name = "SessionClosedError";
  }
}

/** Resolves when `promise` settles or after `ms`, whichever comes first. */
function bounded(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    void promise.finally(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** `incoming` in the order of `shown`; sections `shown` lacks follow their neighbour in `incoming`. */
function keepOrder(shown: Section[], incoming: Section[]): Section[] {
  const byId = new Map(incoming.map((s) => [s.id, s]));
  const known = new Set(shown.map((s) => s.id));
  const result = shown.flatMap((s) => byId.get(s.id) ?? []);
  incoming.forEach((section, index) => {
    if (known.has(section.id)) return;
    const before = incoming[index - 1];
    result.splice(before ? result.findIndex((s) => s.id === before.id) + 1 : 0, 0, section);
  });
  return result;
}

/**
 * The editing session of one page. Edits are kept locally and saved per section after a
 * short pause, one request at a time with the page's revision. When someone else changed
 * the page meanwhile (`revision_conflict`), it reloads the page, keeps the owner's edits
 * to props nobody else changed, and saves again.
 */
export class PageSession {
  private readonly options: Required<Pick<PageSessionOptions, "debounceMs">> & PageSessionOptions;
  private page: PageView | null = null;
  private readonly local = new Map<string, LocalEdit>();
  private readonly fresh = new Map<string, NewLocal>();
  private errors: Record<string, FieldErrors> = {};
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly pending = new Set<string>();
  /** Sections the owner removed; never shown again unless their removal fails. */
  private readonly removed = new Set<string>();
  private closed = false;
  private loadError: string | null = null;
  /** Every request takes the next number when it starts. */
  private seq = 0;
  /** The number of the request whose answer the page shows. */
  private lastApplied = 0;
  /** The number of the last move or removal the editor shows before the server stored it. */
  private localChange = 0;
  /** The number of the last such change the server answered. */
  private confirmed = 0;
  private readonly tasks: (() => Promise<void>)[] = [];
  private draining: Promise<void> | null = null;
  private failed = false;
  private savedAt: number | null = null;
  private listeners = new Set<() => void>();
  private state: SessionState;
  private nextTemp = 1;

  constructor(options: PageSessionOptions) {
    this.options = { debounceMs: 800, ...options };
    this.state = this.compute();
    openSessions.add(this);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): SessionState => this.state;

  /**
   * Loads the page once an earlier session of it has saved and closed, or stopped waiting.
   * When it cannot, the state says why (`loadError`); calling it again tries again.
   */
  async load(): Promise<void> {
    const { api, siteId, pageId } = this.options;
    this.loadError = null;
    this.emit();
    await closing.get(this.key);
    if (this.closed) return;
    const seq = this.begin();
    try {
      this.applyPage(await api.getPage(siteId, pageId), seq);
    } catch (error) {
      if (this.page) return;
      this.loadError = isApiError(error) ? error.code : "network";
      this.emit();
    }
  }

  isClosed(): boolean {
    return this.closed;
  }

  /** Changes a section's props, variant or both, and saves after a pause when they are valid. */
  edit(sectionId: string, change: { props?: Record<string, unknown>; variant?: string }): void {
    this.assertOpen();
    const created = this.fresh.get(sectionId);
    if (created) {
      if (change.props) created.props = change.props;
      if ("variant" in change) created.variant = change.variant;
      created.version++;
      this.revalidate(sectionId, created.type, created.props);
      this.schedule(sectionId);
      this.emit();
      return;
    }
    const stored = this.section(sectionId);
    if (!stored) return;
    const current = this.local.get(sectionId);
    const next: LocalEdit = current
      ? { ...current, version: current.version + 1 }
      : { base: stored, props: stored.props, variant: stored.variant, version: 1 };
    if (change.props) next.props = change.props;
    if ("variant" in change) next.variant = change.variant;
    this.local.set(sectionId, next);
    this.revalidate(sectionId, stored.type, next.props);
    this.schedule(sectionId);
    this.emit();
  }

  /** Adds a section at `index`; it is stored at once when valid, else when its form becomes valid. */
  add(section: NewSection, index?: number): string {
    this.assertOpen();
    const tempId = `new-${this.nextTemp++}`;
    const at = index ?? this.page?.sections.length ?? 0;
    this.fresh.set(tempId, {
      type: section.type,
      variant: section.variant,
      props: section.props,
      index: at,
      version: 1,
      adding: false,
    });
    this.revalidate(tempId, section.type, section.props);
    if (!this.invalid(tempId)) {
      this.pending.add(tempId);
      void this.drain();
    }
    this.emit();
    return tempId;
  }

  duplicate(sectionId: string): void {
    this.assertOpen();
    this.enqueue(async (revision) => {
      const { api, siteId, pageId } = this.options;
      return api.duplicateSection(siteId, pageId, sectionId, revision);
    });
  }

  /**
   * Removes a section. Returns it as it was shown, for an undo, with whether the server
   * removed it; when it did not, the page is reloaded with the section in place.
   */
  remove(sectionId: string): Removal | undefined {
    this.assertOpen();
    const shown = this.state.sections.find((s) => s.id === sectionId);
    if (!shown) return undefined;
    this.cancel(sectionId);
    const created = this.fresh.get(sectionId);
    if (created) {
      const { [sectionId]: _, ...others } = this.errors;
      this.errors = others;
      if (!created.adding) {
        this.fresh.delete(sectionId);
        this.emit();
        return { shown, done: Promise.resolve(true) };
      }
      const done = new Promise<boolean>((resolve) => {
        created.discard = resolve;
      });
      this.emit();
      return { shown, done };
    }
    this.local.delete(sectionId);
    const done = this.removeStored(sectionId);
    this.emit();
    return { shown, done };
  }

  move(sectionId: string, toIndex: number): void {
    this.assertOpen();
    if (!this.page) return;
    const sections = [...this.page.sections];
    const from = sections.findIndex((s) => s.id === sectionId);
    if (from < 0) return;
    const [moved] = sections.splice(from, 1);
    if (moved) sections.splice(toIndex, 0, moved);
    this.page = { ...this.page, sections };
    const change = this.markLocalChange();
    this.enqueue(
      async (revision) => {
        const { api, siteId, pageId } = this.options;
        return api.moveSection(siteId, pageId, sectionId, revision, toIndex);
      },
      () => this.confirm(change),
    );
    this.emit();
  }

  /** Saves every pending edit now and resolves when nothing is left to send. */
  async flush(): Promise<void> {
    for (const [id, timer] of this.timers) {
      clearTimeout(timer);
      this.timers.delete(id);
      if (!this.invalid(id)) this.pending.add(id);
    }
    for (const id of this.local.keys()) if (!this.invalid(id)) this.pending.add(id);
    for (const id of this.fresh.keys()) if (!this.invalid(id)) this.pending.add(id);
    await this.drain();
  }

  /**
   * Saves what is pending, stops telling listeners about changes and refuses further
   * changes. The next session of the page loads once this one has saved, or after
   * `CLOSE_WAIT_MS`.
   */
  close(): Promise<void> {
    this.closed = true;
    this.listeners.clear();
    const key = this.key;
    const previous = closing.get(key);
    const saved = (async () => {
      await previous;
      await this.flush();
    })()
      .catch(() => {})
      .finally(() => openSessions.delete(this));
    const entry: Promise<void> = bounded(saved, CLOSE_WAIT_MS).finally(() => {
      if (closing.get(key) === entry) closing.delete(key);
    });
    closing.set(key, entry);
    return saved;
  }

  private assertOpen() {
    if (this.closed) throw new SessionClosedError();
  }

  private begin(): number {
    return ++this.seq;
  }

  private markLocalChange(): number {
    this.localChange = this.begin();
    return this.localChange;
  }

  private confirm(change: number) {
    this.confirmed = Math.max(this.confirmed, change);
  }

  private get key(): string {
    return `${this.options.siteId}/${this.options.pageId}`;
  }

  private removeStored(sectionId: string): Promise<boolean> {
    this.removed.add(sectionId);
    if (this.page)
      this.page = { ...this.page, sections: this.page.sections.filter((s) => s.id !== sectionId) };
    const change = this.markLocalChange();
    return this.enqueue(
      async (revision) => {
        const { api, siteId, pageId } = this.options;
        return api.removeSection(siteId, pageId, sectionId, revision);
      },
      (ok) => {
        this.confirm(change);
        if (!ok) this.removed.delete(sectionId);
      },
    );
  }

  private section(id: string): Section | undefined {
    return this.page?.sections.find((s) => s.id === id);
  }

  private invalid(id: string): boolean {
    return Object.keys(this.errors[id] ?? {}).length > 0;
  }

  private revalidate(id: string, type: string, props: Record<string, unknown>) {
    const errors = this.options.validate({ type, props });
    const next = { ...this.errors };
    if (Object.keys(errors).length > 0) next[id] = errors;
    else delete next[id];
    this.errors = next;
  }

  private setErrors(id: string, errors: FieldErrors) {
    this.errors = { ...this.errors, [id]: errors };
  }

  private cancel(id: string) {
    const timer = this.timers.get(id);
    if (timer) clearTimeout(timer);
    this.timers.delete(id);
    this.pending.delete(id);
  }

  private schedule(id: string) {
    const existing = this.timers.get(id);
    if (existing) clearTimeout(existing);
    this.timers.delete(id);
    if (this.invalid(id)) return;
    this.timers.set(
      id,
      setTimeout(() => {
        this.timers.delete(id);
        this.pending.add(id);
        void this.drain();
      }, this.options.debounceMs),
    );
  }

  /**
   * Queues a change to the page's structure. Edits waiting for their pause are saved
   * first, so the change (a duplicate, for one) works on what the owner sees.
   * `settle` runs once the server has answered, before the page is replaced, and the
   * returned promise tells whether the change was stored.
   */
  private enqueue(
    run: (revision: number) => Promise<PageResult>,
    settle?: (ok: boolean) => void,
  ): Promise<boolean> {
    let outcome: (ok: boolean) => void = () => {};
    const stored = new Promise<boolean>((resolve) => {
      outcome = resolve;
    });
    for (const [id, timer] of this.timers) {
      clearTimeout(timer);
      this.timers.delete(id);
      if (!this.invalid(id)) this.pending.add(id);
    }
    this.tasks.push(async () => {
      for (let attempt = 1; ; attempt++) {
        if (!this.page) {
          settle?.(false);
          outcome(false);
          return;
        }
        try {
          const seq = this.begin();
          const result = await run(this.page.revision);
          settle?.(true);
          this.applyPage(result.page, seq);
          this.options.onSaved?.();
          outcome(true);
          return;
        } catch (error) {
          if (isApiError(error, "revision_conflict") && attempt < MAX_ATTEMPTS) {
            await this.rebase();
            continue;
          }
          settle?.(false);
          await this.reloadAfterFailure(error);
          outcome(false);
          return;
        }
      }
    });
    void this.drain();
    return stored;
  }

  private drain(): Promise<void> {
    if (this.draining) return this.draining;
    this.draining = (async () => {
      await null;
      try {
        for (;;) {
          const [id] = this.pending;
          if (id !== undefined) {
            this.pending.delete(id);
            this.emit();
            if (this.fresh.has(id)) await this.saveNew(id);
            else await this.saveSection(id);
            continue;
          }
          const task = this.tasks.shift();
          if (!task) break;
          this.emit();
          await task();
        }
      } finally {
        this.draining = null;
        this.emit();
      }
    })();
    this.emit();
    return this.draining;
  }

  private async saveSection(id: string, attempt = 1): Promise<void> {
    const local = this.local.get(id);
    if (!local || !this.page || this.removed.has(id)) return;
    this.revalidate(id, local.base.type, local.props);
    if (this.invalid(id)) return;
    const { api, siteId, pageId } = this.options;
    const version = local.version;
    try {
      const seq = this.begin();
      const result = await api.updateSection(siteId, pageId, id, {
        revision: this.page.revision,
        props: local.props,
        variant: local.variant ?? null,
      });
      this.applyPage(result.page, seq);
      const current = this.local.get(id);
      const stored = this.section(id);
      if (current && current.version === version) this.local.delete(id);
      else if (current && stored) current.base = stored;
      this.failed = false;
      this.savedAt = Date.now();
      this.options.onSaved?.();
    } catch (error) {
      if (isApiError(error, "revision_conflict") && attempt < MAX_ATTEMPTS) {
        await this.rebase();
        await this.saveSection(id, attempt + 1);
        return;
      }
      if (isApiError(error, "invalid_props")) {
        const issues = (error.details as { issues?: Issue[] } | undefined)?.issues ?? [];
        this.setErrors(id, this.options.issueErrors(local.base.type, issues, ["props"]));
        return;
      }
      this.failed = true;
      this.options.onError?.(error);
    }
  }

  private async saveNew(tempId: string, attempt = 1): Promise<void> {
    const created = this.fresh.get(tempId);
    if (!created || !this.page || created.adding) return;
    this.revalidate(tempId, created.type, created.props);
    if (this.invalid(tempId)) return;
    const { api, siteId, pageId } = this.options;
    const version = created.version;
    created.adding = true;
    try {
      const seq = this.begin();
      const result = await api.addSection(siteId, pageId, {
        revision: this.page.revision,
        index: Math.min(created.index, this.page.sections.length),
        section: {
          type: created.type,
          ...(created.variant !== undefined && { variant: created.variant }),
          props: created.props,
        },
      });
      this.fresh.delete(tempId);
      const { [tempId]: _, ...others } = this.errors;
      this.errors = others;
      if (created.discard) {
        const discard = created.discard;
        this.applyPage(result.page, seq);
        void this.removeStored(result.sectionId).then(discard);
        return;
      }
      this.applyPage(result.page, seq);
      const stored = this.section(result.sectionId);
      if (stored && created.version !== version) {
        this.local.set(result.sectionId, {
          base: stored,
          props: created.props,
          variant: created.variant,
          version: 1,
        });
        this.pending.add(result.sectionId);
      }
      this.failed = false;
      this.savedAt = Date.now();
      this.options.onAdded?.(tempId, result.sectionId);
      this.options.onSaved?.();
    } catch (error) {
      created.adding = false;
      if (created.discard) {
        this.fresh.delete(tempId);
        created.discard(true);
        this.emit();
        return;
      }
      if (isApiError(error, "revision_conflict") && attempt < MAX_ATTEMPTS) {
        await this.rebase();
        await this.saveNew(tempId, attempt + 1);
        return;
      }
      if (isApiError(error, "invalid_props")) {
        const issues = (error.details as { issues?: Issue[] } | undefined)?.issues ?? [];
        this.setErrors(
          tempId,
          this.options.issueErrors(created.type, issues, ["section", "props"]),
        );
        return;
      }
      this.failed = true;
      this.options.onError?.(error);
    }
  }

  /** Reloads the page and replays the owner's edits on top of what is stored now. */
  private async rebase(): Promise<void> {
    const { api, siteId, pageId } = this.options;
    const seq = this.begin();
    const latest = await api.getPage(siteId, pageId);
    const report: ConflictReport = { collisions: [], removed: [] };
    for (const [id, edit] of this.local) {
      const theirs = latest.sections.find((s) => s.id === id);
      if (!theirs) {
        this.local.delete(id);
        this.cancel(id);
        report.removed.push(id);
        continue;
      }
      const { merged, collisions } = rebaseProps(edit.base.props, edit.props, theirs.props);
      let variant = theirs.variant;
      if (edit.variant !== edit.base.variant) {
        if (theirs.variant !== edit.base.variant && theirs.variant !== edit.variant)
          collisions.push("variant");
        else variant = edit.variant;
      }
      if (collisions.length > 0) report.collisions.push({ sectionId: id, keys: collisions });
      if (deepEqual(merged, theirs.props) && variant === theirs.variant) {
        this.local.delete(id);
        continue;
      }
      this.local.set(id, { base: theirs, props: merged, variant, version: edit.version + 1 });
    }
    this.applyPage(latest, seq);
    this.options.onConflict?.(report);
  }

  private async reloadAfterFailure(error: unknown) {
    this.failed = true;
    this.options.onError?.(error);
    try {
      const { api, siteId, pageId } = this.options;
      const seq = this.begin();
      this.applyPage(await api.getPage(siteId, pageId), seq);
    } catch {}
  }

  /**
   * Shows the page of the answer to request `seq`, without the sections the owner removed.
   * An answer to a request older than the one shown is dropped. While a move or removal
   * the editor shows is not stored yet, the sections keep the order the editor shows.
   */
  private applyPage(page: PageView, seq: number) {
    if (seq <= this.lastApplied) return;
    this.lastApplied = seq;
    let sections = page.sections.filter((s) => !this.removed.has(s.id));
    if (this.page && this.confirmed < this.localChange)
      sections = keepOrder(this.page.sections, sections);
    this.page = { ...page, sections };
    this.emit();
  }

  private compute(): SessionState {
    const page = this.page;
    const sections: DisplaySection[] = (page?.sections ?? []).map((section) => {
      const edit = this.local.get(section.id);
      if (!edit) return section;
      const shown: DisplaySection = { ...section, props: edit.props, unsaved: true };
      if (edit.variant === undefined) delete shown.variant;
      else shown.variant = edit.variant;
      return shown;
    });
    const shownNew = [...this.fresh].filter(([, created]) => !created.discard);
    for (const [id, created] of shownNew.sort((a, b) => a[1].index - b[1].index)) {
      const shown: DisplaySection = {
        id,
        type: created.type as Section["type"],
        props: created.props,
        isNew: true,
        unsaved: true,
        ...(created.variant !== undefined && { variant: created.variant }),
      };
      sections.splice(Math.min(created.index, sections.length), 0, shown);
    }
    let status: SaveStatus;
    if (!page) status = this.loadError ? "error" : "loading";
    else if (this.draining) status = "saving";
    else if (this.timers.size > 0 || this.pending.size > 0 || this.tasks.length > 0)
      status = "pending";
    else if (Object.keys(this.errors).length > 0) status = "invalid";
    else if (this.failed) status = "error";
    else status = "saved";
    return {
      page,
      sections,
      errors: this.errors,
      status,
      savedAt: this.savedAt,
      loadError: page ? null : this.loadError,
    };
  }

  private emit() {
    this.state = this.compute();
    for (const listener of this.listeners) listener();
  }
}
