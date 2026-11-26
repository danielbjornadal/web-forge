import type { Section } from "@forge/schema";
import { isApiError } from "../api/client";
import type { SiteView } from "../api/types";
import type { SettingsApi } from "./settings-save";
import { deepEqual, rebaseProps } from "./values";

export type ChromeKey = "header" | "footer";
export const chromeKeys: readonly ChromeKey[] = ["header", "footer"];

/** Someone else changed or replaced a section the owner was editing; the edit is not stored. */
export type ChromeConflict = {
  /** The section as the server had it when the conflict was found; `undefined` when removed. */
  theirs: Section | undefined;
};

export type ChromeState = {
  /** Header and footer edits the server has not stored yet. */
  edits: Partial<Record<ChromeKey, Section>>;
  /** Edits waiting for the owner to keep them or take the server's version. */
  conflicts: Partial<Record<ChromeKey, ChromeConflict>>;
  /** Edits whose last save failed for another reason than a conflict. */
  failed: Partial<Record<ChromeKey, true>>;
  /** The section being saved right now. */
  saving: ChromeKey | null;
  /** An edit is waiting, being saved, failed or in conflict. */
  busy: boolean;
};

export type ChromeStoreDeps = {
  api: SettingsApi;
  /** Whether a section may be saved, i.e. its fields are valid. */
  canSave: (section: Section) => boolean;
  /** A save stored the site, or the site was loaded from the server. */
  setSite: (site: SiteView) => void;
  debounceMs?: number;
};

/** What the screens showing the store hear about; nobody hears it while none is open. */
export type ChromeEvents = {
  onSaved?: () => void;
  /** Someone else changed other fields of the section; the owner's changes were kept on top. */
  onMerged?: () => void;
  onError?: (error: unknown) => void;
};

/** An edit with the section it started from. */
type ChromeEdit = { base: Section | undefined; section: Section };

const MAX_ATTEMPTS = 3;

const stores = new Map<string, ChromeStore>();

/** The header and footer store of a site, created on first use and kept while the app runs. */
export function chromeStore(siteId: string, deps: ChromeStoreDeps): ChromeStore {
  let store = stores.get(siteId);
  if (!store) {
    store = new ChromeStore(siteId, deps);
    stores.set(siteId, store);
  }
  return store;
}

/** The store of a site if an editor ever opened it. */
export function existingChromeStore(siteId: string): ChromeStore | undefined {
  return stores.get(siteId);
}

/** Saves every store; true when no header or footer edit is left unsaved or in conflict. */
export async function flushChromeStores(): Promise<boolean> {
  const all = [...stores.values()];
  await Promise.all(all.map((store) => store.flush()));
  return all.every((store) => !store.hasUnsaved());
}

/** Forgets every store, on sign-out. */
export function dropChromeStores(): void {
  for (const store of stores.values()) store.dispose();
  stores.clear();
}

/**
 * The header and footer edits of one site. Edits are saved to the settings after a short
 * pause, one save at a time, whether or not an editor shows them. When someone else changed
 * the settings meanwhile, it reloads the site and keeps the owner's changes to fields nobody
 * else changed; when both changed the same field, or the section was replaced, the edit waits
 * for the owner to keep it or take theirs.
 */
export class ChromeStore {
  private readonly deps: ChromeStoreDeps & { debounceMs: number };
  private local: Partial<Record<ChromeKey, ChromeEdit>> = {};
  private conflicts: Partial<Record<ChromeKey, ChromeConflict>> = {};
  /** Conflicts the owner chose to keep their version of; saved like any edit. */
  private readonly keeping = new Set<ChromeKey>();
  private failed: Partial<Record<ChromeKey, true>> = {};
  private saving: ChromeKey | null = null;
  private readonly timers = new Map<ChromeKey, ReturnType<typeof setTimeout>>();
  private chain: Promise<void> = Promise.resolve();
  private known: SiteView | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly handlers = new Set<ChromeEvents>();
  private state: ChromeState = { edits: {}, conflicts: {}, failed: {}, saving: null, busy: false };

  constructor(
    readonly siteId: string,
    deps: ChromeStoreDeps,
  ) {
    this.deps = { debounceMs: 800, ...deps };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): ChromeState => this.state;

  /** Lets an open screen hear about saves, merges and errors. */
  listen(events: ChromeEvents): () => void {
    this.handlers.add(events);
    return () => this.handlers.delete(events);
  }

  /** The site as a screen has it; the newest one seen is the base of the next save. */
  observe(site: SiteView): void {
    if (!this.known || site.draftRevision >= this.known.draftRevision) this.known = site;
  }

  /** Whether an edit is not stored: waiting, being saved, failed or in conflict. */
  hasUnsaved(): boolean {
    return Object.keys(this.local).length > 0;
  }

  edit(key: ChromeKey, section: Section): void {
    const current = this.local[key];
    this.local = {
      ...this.local,
      [key]: { base: current ? current.base : this.known?.settings[key], section },
    };
    if (!this.blocked(key)) this.schedule(key);
    this.emit();
  }

  /**
   * Sends the owner's version over the server's version found at the conflict. Refused
   * (false) while that section is being saved.
   */
  keepMine(key: ChromeKey): boolean {
    const conflict = this.conflicts[key];
    const edit = this.local[key];
    if (!conflict || !edit || this.saving === key) return false;
    this.local = { ...this.local, [key]: { base: conflict.theirs, section: edit.section } };
    this.keeping.add(key);
    void this.save(key);
    this.emit();
    return true;
  }

  /**
   * Drops the owner's edit and loads the site from the server. Refused (false) while that
   * section is being saved.
   */
  async takeTheirs(key: ChromeKey): Promise<boolean> {
    if (!this.conflicts[key] || this.saving === key) return false;
    this.dropConflict(key);
    this.dropEdit(key);
    this.emit();
    try {
      this.store(await this.deps.api.getSite(this.siteId));
    } catch (error) {
      this.tell((h) => h.onError?.(error));
    }
    return true;
  }

  /** Sends every edit not waiting for the owner now; resolves when each save has settled. */
  async flush(): Promise<void> {
    for (const key of chromeKeys) {
      if (!this.local[key] || this.blocked(key)) continue;
      clearTimeout(this.timers.get(key));
      this.timers.delete(key);
      void this.save(key);
    }
    await this.chain;
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.listeners.clear();
    this.handlers.clear();
  }

  private blocked(key: ChromeKey): boolean {
    return Boolean(this.conflicts[key]) && !this.keeping.has(key);
  }

  private schedule(key: ChromeKey) {
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        void this.save(key);
      }, this.deps.debounceMs),
    );
  }

  private save(key: ChromeKey): Promise<void> {
    this.chain = this.chain.then(() => this.send(key));
    return this.chain;
  }

  private async send(key: ChromeKey): Promise<void> {
    const first = this.local[key];
    if (!first || this.blocked(key) || !this.deps.canSave(first.section) || !this.known) return;
    const { api } = this.deps;
    this.saving = key;
    this.emit();
    try {
      let site = this.known;
      for (let attempt = 1; ; attempt++) {
        const edit = this.local[key];
        if (!edit || this.blocked(key)) return;
        try {
          const saved = await api.updateSettings(site.id, site.draftRevision, {
            [key]: edit.section,
          });
          this.store(saved);
          const current = this.local[key];
          if (current?.section === edit.section) this.dropEdit(key);
          else if (current)
            this.local = { ...this.local, [key]: { ...current, base: edit.section } };
          this.dropConflict(key);
          this.setFailed(key, false);
          this.tell((h) => h.onSaved?.());
          return;
        } catch (error) {
          if (!isApiError(error, "revision_conflict") || attempt >= MAX_ATTEMPTS) throw error;
          site = await api.getSite(site.id);
          this.store(site);
          const theirs = site.settings[key];
          if (!this.rebase(key, theirs)) {
            this.keeping.delete(key);
            this.conflicts = { ...this.conflicts, [key]: { theirs } };
            this.setFailed(key, false);
            return;
          }
        }
      }
    } catch (error) {
      this.keeping.delete(key);
      this.setFailed(key, true);
      this.tell((h) => h.onError?.(error));
    } finally {
      this.saving = null;
      this.emit();
    }
  }

  /**
   * Replays the owner's edit on the server's section. False when both changed the same
   * field, or the server's section is another one or gone.
   */
  private rebase(key: ChromeKey, theirs: Section | undefined): boolean {
    const edit = this.local[key];
    if (!edit) return true;
    const { base, section } = edit;
    if (deepEqual(theirs, base)) return true;
    if (!theirs || !base || theirs.id !== base.id || theirs.type !== base.type) return false;
    const { merged, collisions } = rebaseProps(base.props, section.props, theirs.props);
    let variant = theirs.variant;
    if (section.variant !== base.variant) {
      if (theirs.variant !== base.variant && theirs.variant !== section.variant) return false;
      variant = section.variant;
    }
    if (collisions.length > 0) return false;
    const next: Section = { ...theirs, props: merged };
    if (variant === undefined) delete next.variant;
    else next.variant = variant;
    this.local = { ...this.local, [key]: { base: theirs, section: next } };
    this.tell((h) => h.onMerged?.());
    return true;
  }

  private store(site: SiteView) {
    this.observe(site);
    this.deps.setSite(site);
  }

  private tell(call: (handlers: ChromeEvents) => void) {
    for (const handlers of this.handlers) call(handlers);
  }

  private setFailed(key: ChromeKey, failed: boolean) {
    const { [key]: _, ...rest } = this.failed;
    this.failed = failed ? { ...rest, [key]: true } : rest;
  }

  private dropEdit(key: ChromeKey) {
    clearTimeout(this.timers.get(key));
    this.timers.delete(key);
    const { [key]: _, ...rest } = this.local;
    this.local = rest;
    this.setFailed(key, false);
  }

  private dropConflict(key: ChromeKey) {
    this.keeping.delete(key);
    const { [key]: _, ...rest } = this.conflicts;
    this.conflicts = rest;
  }

  private emit() {
    const edits: Partial<Record<ChromeKey, Section>> = {};
    for (const key of chromeKeys) {
      const edit = this.local[key];
      if (edit) edits[key] = edit.section;
    }
    this.state = {
      edits,
      conflicts: this.conflicts,
      failed: this.failed,
      saving: this.saving,
      busy: this.saving !== null || this.timers.size > 0 || Object.keys(this.local).length > 0,
    };
    for (const listener of this.listeners) listener();
  }
}
