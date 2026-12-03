import {
  localeInfo,
  type RichTextBlock,
  type RichTextDocument,
  type RichTextListItem,
  type SiteLocale,
  type TranslatableText,
} from "@forge/schema";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/endpoints";
import type { TranslationChanges, TranslationsView, TranslationText } from "../../api/types";

export function useTranslations(siteId: string) {
  return useQuery({
    queryKey: ["translations", siteId],
    queryFn: () => api.getTranslations(siteId),
  });
}

/** A language's own name in the Studio's language, such as `English` or `Engelsk`. */
export function languageName(locale: SiteLocale, uiLocale: string): string {
  try {
    const name = new Intl.DisplayNames([uiLocale], { type: "language" }).of(
      localeInfo[locale].prefix,
    );
    if (name) return name.charAt(0).toLocaleUpperCase(uiLocale) + name.slice(1);
  } catch {}
  return localeInfo[locale].name;
}

function blockText(blocks: readonly (RichTextBlock | RichTextListItem)[]): string[] {
  return blocks.flatMap((block) =>
    block.type === "paragraph" || block.type === "heading"
      ? [(block.content ?? []).map((node) => (node.type === "text" ? node.text : "\n")).join("")]
      : blockText(block.content),
  );
}

/** A text or rich text as plain text, a paragraph per line. */
export function plainText(value: TranslatableText): string {
  return typeof value === "string"
    ? value
    : blockText((value as RichTextDocument).content).join("\n");
}

export type TextFilter = "missing" | "all";

/** A part of the list: the whole site, a page with its address, or a collection. */
export type TextGroup =
  | { kind: "site"; id: "site"; texts: TranslationText[] }
  | { kind: "page"; id: string; page: TranslationsView["pages"][number]; texts: TranslationText[] }
  | { kind: "collection"; id: string; texts: TranslationText[] };

/**
 * The texts to show for translating into `locale`, by the place of their first use: the whole
 * site, then each page in order (every page when showing all, so its address can be
 * translated), then each collection. `missing` shows texts without a translation, and those
 * in `keep`, which the owner is editing, so a row does not vanish as it is filled in. `search`
 * matches the original or the translation, ignoring case.
 */
export function textGroups(
  view: TranslationsView,
  locale: SiteLocale,
  options: { filter: TextFilter; search: string; keep: ReadonlySet<string> },
): TextGroup[] {
  const query = options.search.trim().toLocaleLowerCase();
  const shown = (text: TranslationText) => {
    const translation = text.translations[locale];
    if (options.filter === "missing" && translation !== undefined && !options.keep.has(text.key))
      return false;
    if (!query) return true;
    return [text.source, translation]
      .filter((value): value is TranslatableText => value !== undefined)
      .some((value) => plainText(value).toLocaleLowerCase().includes(query));
  };
  const site: TextGroup = { kind: "site", id: "site", texts: [] };
  const pages = new Map(
    view.pages.map((page) => [
      page.id,
      { kind: "page", id: page.id, page, texts: [] } as TextGroup,
    ]),
  );
  const collections = new Map<string, TextGroup>();
  for (const text of view.texts) {
    if (!shown(text)) continue;
    const use = text.uses[0];
    if (use?.area === "page" && use.pageId && pages.has(use.pageId))
      pages.get(use.pageId)?.texts.push(text);
    else if (use?.area === "collection" && use.collectionId) {
      const group = collections.get(use.collectionId) ?? {
        kind: "collection",
        id: use.collectionId,
        texts: [],
      };
      group.texts.push(text);
      collections.set(use.collectionId, group);
    } else site.texts.push(text);
  }
  const showEmptyPages = options.filter === "all" && !query;
  return [site, ...pages.values(), ...collections.values()].filter(
    (group) => group.texts.length > 0 || (group.kind === "page" && showEmptyPages),
  );
}

export type SaveStatus = "saved" | "pending" | "saving" | "error";

type Deps = {
  save: (changes: TranslationChanges) => Promise<TranslationsView>;
  onSaved: (view: TranslationsView) => void;
  onError: (error: unknown) => void;
  /** Whether a failed save is worth sending again; a refused one is dropped. */
  retryable: (error: unknown) => boolean;
  delayMs?: number;
};

type TextChange = TranslationChanges["texts"][number];
type PathChange = TranslationChanges["paths"][number];

/**
 * Collects the owner's edits of translations and page addresses and saves them together
 * `delayMs` (0.8 seconds) after the last one, one request at a time. A save that failed but is
 * `retryable` keeps its edits, unless they were edited again meanwhile, and sends them with the
 * next edit; a refused one drops them.
 */
export class TranslationSaver {
  private texts = new Map<string, TextChange>();
  private paths = new Map<string, PathChange>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private status: SaveStatus = "saved";
  private listeners = new Set<() => void>();

  constructor(private readonly deps: Deps) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getStatus = (): SaveStatus => this.status;

  private setStatus(status: SaveStatus) {
    if (status === this.status) return;
    this.status = status;
    for (const listener of this.listeners) listener();
  }

  /** The value waiting to be saved for a text, or undefined when there is none. */
  pendingText(locale: SiteLocale, key: string): TextChange | undefined {
    return this.texts.get(`${locale}:${key}`);
  }

  pendingPath(locale: SiteLocale, pageId: string): PathChange | undefined {
    return this.paths.get(`${locale}:${pageId}`);
  }

  setText(change: TextChange) {
    this.texts.set(`${change.locale}:${change.key}`, change);
    this.schedule();
  }

  setPath(change: PathChange) {
    this.paths.set(`${change.locale}:${change.pageId}`, change);
    this.schedule();
  }

  private schedule() {
    clearTimeout(this.timer);
    this.setStatus("pending");
    this.timer = setTimeout(() => void this.flush(), this.deps.delayMs ?? 800);
  }

  /** Saves what is waiting now, after a save in flight. */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    while (this.running) await this.running;
    if (this.texts.size === 0 && this.paths.size === 0) return;
    const texts = new Map(this.texts);
    const paths = new Map(this.paths);
    this.texts.clear();
    this.paths.clear();
    this.setStatus("saving");
    this.running = this.deps
      .save({ texts: [...texts.values()], paths: [...paths.values()] })
      .then((view) => {
        this.deps.onSaved(view);
        this.setStatus(this.texts.size + this.paths.size > 0 ? "pending" : "saved");
      })
      .catch((error: unknown) => {
        if (this.deps.retryable(error)) {
          for (const [id, change] of texts) if (!this.texts.has(id)) this.texts.set(id, change);
          for (const [id, change] of paths) if (!this.paths.has(id)) this.paths.set(id, change);
        }
        this.setStatus("error");
        this.deps.onError(error);
      })
      .finally(() => {
        this.running = null;
      });
    await this.running;
  }
}
