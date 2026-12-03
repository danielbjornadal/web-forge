import { afterEach, describe, expect, it, vi } from "vitest";
import type { TranslationsView, TranslationText } from "../../api/types";
import { type TextFilter, TranslationSaver, textGroups } from "./languages-data";

const text = (key: string, source: string, pageId: string | null, translated?: string) =>
  ({
    key,
    kind: "text",
    source,
    multiline: false,
    uses: [
      pageId
        ? { area: "page", pageId, path: [], field: "title", slot: `p:${pageId}:title` }
        : { area: "site", path: [], field: "seo.description", slot: "site:seo.description" },
    ],
    translations: translated ? { "en-GB": translated } : {},
    suggestions: {},
  }) as TranslationText;

const view: TranslationsView = {
  siteId: "s",
  draftRevision: 1,
  locale: "nb-NO",
  languages: [{ locale: "en-GB", live: true, translated: 1, total: 3 }],
  texts: [
    text("a", "Ferskt brød", null),
    text("b", "Om oss", "about", "About us"),
    text("c", "Kontakt", "contact"),
  ],
  pages: [
    { id: "home", path: "/", title: "Hjem", paths: {} },
    { id: "about", path: "/om-oss", title: "Om oss", paths: {} },
    { id: "contact", path: "/kontakt", title: "Kontakt", paths: {} },
  ],
};

describe("textGroups", () => {
  it.each<[string, TextFilter, string, string[], Record<string, string[]>]>([
    ["only texts to translate", "missing", "", [], { site: ["a"], contact: ["c"] }],
    [
      "a text being translated while it is",
      "missing",
      "",
      ["b"],
      { site: ["a"], about: ["b"], contact: ["c"] },
    ],
    [
      "every page when showing all",
      "all",
      "",
      [],
      { site: ["a"], home: [], about: ["b"], contact: ["c"] },
    ],
    ["texts whose translation matches the search", "all", "about", [], { about: ["b"] }],
  ])("shows %s", (_name, filter, search, keep, expected) => {
    const groups = textGroups(view, "en-GB", { filter, search, keep: new Set(keep) });
    expect(
      Object.fromEntries(groups.map((group) => [group.id, group.texts.map((t) => t.key)])),
    ).toEqual(expected);
  });
});

describe("TranslationSaver", () => {
  afterEach(() => vi.useRealTimers());

  it("saves the last of quick edits once, after a pause", async () => {
    vi.useFakeTimers();
    const save = vi.fn(async () => view);
    const saver = new TranslationSaver({
      save,
      onSaved: () => {},
      onError: () => {},
      retryable: () => true,
    });
    for (const value of ["F", "Fre", "Fresh bread"])
      saver.setText({ key: "a", locale: "en-GB", value });
    await vi.advanceTimersByTimeAsync(799);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledExactlyOnceWith({
      texts: [{ key: "a", locale: "en-GB", value: "Fresh bread" }],
      paths: [],
    });
    expect(saver.getStatus()).toBe("saved");
  });

  it.each([
    ["keeps an edit that did not reach the API for the next save", true, 1],
    ["drops an edit the API refused", false, 0],
  ])("%s", async (_name, retryable, kept) => {
    const saver = new TranslationSaver({
      save: async () => {
        throw new Error("failed");
      },
      onSaved: () => {},
      onError: () => {},
      retryable: () => retryable,
    });
    saver.setText({ key: "a", locale: "en-GB", value: "Fresh bread" });
    await saver.flush();
    expect(saver.getStatus()).toBe("error");
    expect(saver.pendingText("en-GB", "a") ? 1 : 0).toBe(kept);
  });
});
