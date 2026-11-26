import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { PageView } from "../api/types";
import { PageSession, type PageSessionApi, SessionClosedError } from "./page-session";

const page = (revision: number, props: Record<string, unknown>): PageView => ({
  id: "page-1",
  path: "/",
  title: "Home",
  position: 0,
  revision,
  updatedAt: "2026-11-26T12:00:00.000Z",
  sections: [{ id: "hero-1", type: "hero", props }],
});

function sessionWith(api: Partial<PageSessionApi>, onConflict = vi.fn()) {
  return new PageSession({
    api: {
      getPage: vi.fn(),
      updateSection: vi.fn(),
      addSection: vi.fn(),
      moveSection: vi.fn(),
      duplicateSection: vi.fn(),
      removeSection: vi.fn(),
      ...api,
    },
    siteId: "site-1",
    pageId: "page-1",
    validate: () => ({}),
    issueErrors: () => ({}),
    onConflict,
  });
}

describe("PageSession", () => {
  afterEach(async () => {
    if (vi.isFakeTimers()) await vi.runOnlyPendingTimersAsync();
    vi.useRealTimers();
  });

  it("saves a section's pending edit before duplicating it", async () => {
    const calls: string[] = [];
    const updateSection = vi.fn<PageSessionApi["updateSection"]>(
      async (_s, _p, sectionId, input) => {
        calls.push(`update ${String(input.props?.heading)}`);
        return { page: page(2, input.props ?? {}), sectionId };
      },
    );
    const duplicateSection = vi.fn<PageSessionApi["duplicateSection"]>(
      async (_s, _p, sectionId, revision) => {
        calls.push(`duplicate at revision ${revision}`);
        return { page: page(3, { heading: "New heading" }), sectionId };
      },
    );
    const session = sessionWith({
      getPage: vi.fn(async () => page(1, { heading: "Old heading" })),
      updateSection,
      duplicateSection,
    });
    await session.load();

    session.edit("hero-1", { props: { heading: "New heading" } });
    session.duplicate("hero-1");
    await vi.waitFor(() => expect(duplicateSection).toHaveBeenCalled());

    expect(calls).toEqual(["update New heading", "duplicate at revision 2"]);
  });

  it("keeps a section removed while its save is in flight removed, and removes it after the save", async () => {
    let answerSave: (() => void) | undefined;
    const calls: string[] = [];
    const updateSection = vi.fn<PageSessionApi["updateSection"]>(
      (_s, _p, sectionId, input) =>
        new Promise((resolve) => {
          answerSave = () => {
            calls.push("save answered");
            resolve({ page: page(2, input.props ?? {}), sectionId });
          };
        }),
    );
    let answerRemove: (() => void) | undefined;
    const removeSection = vi.fn<PageSessionApi["removeSection"]>(
      (_s, _p, sectionId, revision) =>
        new Promise((resolve) => {
          calls.push(`remove at revision ${revision}`);
          answerRemove = () => resolve({ page: { ...page(3, {}), sections: [] }, sectionId });
        }),
    );
    const session = sessionWith({
      getPage: vi.fn(async () => page(1, { heading: "Old heading" })),
      updateSection,
      removeSection,
    });
    await session.load();

    session.edit("hero-1", { props: { heading: "New heading" } });
    const saving = session.flush();
    await vi.waitFor(() => expect(answerSave).toBeDefined());
    session.remove("hero-1");
    answerSave?.();
    await vi.waitFor(() => expect(answerRemove).toBeDefined());
    expect(session.getState().sections).toEqual([]);
    answerRemove?.();
    await saving;

    expect(calls).toEqual(["save answered", "remove at revision 2"]);
    expect(session.getState().sections).toEqual([]);
  });

  it("keeps saving after a flush with nothing to save", async () => {
    const updateSection = vi.fn<PageSessionApi["updateSection"]>(
      async (_s, _p, sectionId, input) => ({
        page: page(2, input.props ?? {}),
        sectionId,
      }),
    );
    const session = sessionWith({
      getPage: vi.fn(async () => page(1, { heading: "Old heading" })),
      updateSection,
    });
    await session.load();
    await session.flush();

    session.edit("hero-1", { props: { heading: "New heading" } });
    await session.flush();

    expect(updateSection).toHaveBeenCalledTimes(1);
    expect(session.getState().status).toBe("saved");
  });

  it("reloads the page on a revision conflict and saves the owner's edit on top of the other change", async () => {
    const stored = page(1, { heading: "Old heading", subheading: "Old subheading" });
    const changedByAgent = page(2, { heading: "Old heading", subheading: "Agent subheading" });
    const updateSection = vi
      .fn<PageSessionApi["updateSection"]>()
      .mockRejectedValueOnce(
        new ApiError(409, "revision_conflict", "changed", { currentRevision: 2 }),
      )
      .mockImplementation(async (_s, _p, sectionId, input) => ({
        page: { ...page(3, input.props ?? {}) },
        sectionId,
      }));
    const getPage = vi
      .fn<PageSessionApi["getPage"]>()
      .mockResolvedValueOnce(stored)
      .mockResolvedValueOnce(changedByAgent);
    const onConflict = vi.fn();
    const session = sessionWith({ getPage, updateSection }, onConflict);
    await session.load();

    session.edit("hero-1", { props: { heading: "My heading", subheading: "Old subheading" } });
    await session.flush();

    expect(updateSection).toHaveBeenCalledTimes(2);
    expect(updateSection).toHaveBeenLastCalledWith("site-1", "page-1", "hero-1", {
      revision: 2,
      props: { heading: "My heading", subheading: "Agent subheading" },
      variant: null,
    });
    expect(onConflict).toHaveBeenCalledWith({ collisions: [], removed: [] });
    expect(session.getState().status).toBe("saved");
    expect(session.getState().sections[0]?.props).toEqual({
      heading: "My heading",
      subheading: "Agent subheading",
    });
  });

  it("removes a new section the owner removed while it was being added, and never shows it", async () => {
    let answerAdd: (() => void) | undefined;
    const stored = page(1, { heading: "Old heading" });
    const addSection = vi.fn<PageSessionApi["addSection"]>(
      () =>
        new Promise((resolve) => {
          answerAdd = () =>
            resolve({
              page: {
                ...stored,
                revision: 2,
                sections: [...stored.sections, { id: "text-1", type: "text", props: {} }],
              },
              sectionId: "text-1",
            });
        }),
    );
    const removeSection = vi.fn<PageSessionApi["removeSection"]>(async (_s, _p, sectionId) => ({
      page: { ...stored, revision: 3 },
      sectionId,
    }));
    const session = sessionWith({ getPage: vi.fn(async () => stored), addSection, removeSection });
    await session.load();

    const tempId = session.add({ type: "text", props: {} });
    await vi.waitFor(() => expect(answerAdd).toBeDefined());
    const removal = session.remove(tempId);
    answerAdd?.();

    expect(session.getState().sections.map((s) => s.id)).toEqual(["hero-1"]);
    expect(await removal?.done).toBe(true);
    expect(removeSection).toHaveBeenCalledWith("site-1", "page-1", "text-1", 2);
    expect(session.getState().sections.map((s) => s.id)).toEqual(["hero-1"]);
  });

  it.each([
    { outcome: "is stored", fails: false, removed: true, shown: [] },
    { outcome: "fails", fails: true, removed: false, shown: ["hero-1"] },
  ])(
    "reports whether a removal $outcome and shows the page as stored",
    async ({ fails, removed, shown }) => {
      const stored = page(1, { heading: "Old heading" });
      const session = sessionWith({
        getPage: vi.fn(async () => stored),
        removeSection: vi.fn(async (_s, _p, sectionId) => {
          if (fails) throw new ApiError(500, "internal", "Something went wrong");
          return { page: { ...stored, revision: 2, sections: [] }, sectionId };
        }),
      });
      await session.load();

      const removal = session.remove("hero-1");

      expect(await removal?.done).toBe(removed);
      expect(session.getState().sections.map((s) => s.id)).toEqual(shown);
    },
  );

  it("loads a page only after the previous session of that page saved its edits", async () => {
    let answerSave: (() => void) | undefined;
    const calls: string[] = [];
    const getPage = vi.fn(async () => {
      calls.push("load");
      return page(1, { heading: "Old heading" });
    });
    const updateSection = vi.fn<PageSessionApi["updateSection"]>(
      (_s, _p, sectionId, input) =>
        new Promise((resolve) => {
          answerSave = () => {
            calls.push("save answered");
            resolve({ page: page(2, input.props ?? {}), sectionId });
          };
        }),
    );
    const first = sessionWith({ getPage, updateSection });
    await first.load();
    first.edit("hero-1", { props: { heading: "New heading" } });
    void first.close();

    const second = sessionWith({ getPage, updateSection });
    const loading = second.load();
    await vi.waitFor(() => expect(answerSave).toBeDefined());
    answerSave?.();
    await loading;

    expect(calls).toEqual(["load", "save answered", "load"]);
  });

  it.each<[string, (session: PageSession) => unknown]>([
    ["edit", (session) => session.edit("hero-1", { props: { heading: "New heading" } })],
    ["add", (session) => session.add({ type: "text", props: {} })],
    ["duplicate", (session) => session.duplicate("hero-1")],
    ["move", (session) => session.move("hero-1", 0)],
    ["remove", (session) => session.remove("hero-1")],
  ])("refuses to %s on a closed session", async (_name, change) => {
    const api = {
      getPage: vi.fn(async () => page(1, { heading: "Old heading" })),
      updateSection: vi.fn(),
      addSection: vi.fn(),
      moveSection: vi.fn(),
      duplicateSection: vi.fn(),
      removeSection: vi.fn(),
    };
    const session = sessionWith(api);
    await session.load();
    await session.close();

    expect(() => change(session)).toThrow(SessionClosedError);
    await session.flush();
    for (const call of [
      api.updateSection,
      api.addSection,
      api.moveSection,
      api.duplicateSection,
      api.removeSection,
    ])
      expect(call).not.toHaveBeenCalled();
  });

  it("loads a page after 15 seconds when the previous session of that page never finishes saving", async () => {
    vi.useFakeTimers();
    const getPage = vi.fn(async () => page(1, { heading: "Old heading" }));
    const updateSection = vi.fn<PageSessionApi["updateSection"]>(() => new Promise(() => {}));
    const first = sessionWith({ getPage, updateSection });
    await first.load();
    first.edit("hero-1", { props: { heading: "New heading" } });
    void first.close();

    const second = sessionWith({ getPage, updateSection });
    const loading = second.load();
    await vi.advanceTimersByTimeAsync(14_999);
    expect(getPage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await loading;

    expect(getPage).toHaveBeenCalledTimes(2);
    expect(second.getState().sections.map((s) => s.id)).toEqual(["hero-1"]);
  });

  it("keeps a move the editor shows when a save that started before it answers", async () => {
    const hero = { id: "hero-1", type: "hero" as const, props: { heading: "Old heading" } };
    const text = { id: "text-1", type: "text" as const, props: {} };
    const at = (revision: number, sections: PageView["sections"]): PageView => ({
      ...page(revision, {}),
      sections,
    });
    let answerSave: (() => void) | undefined;
    const updateSection = vi.fn<PageSessionApi["updateSection"]>(
      (_s, _p, sectionId, input) =>
        new Promise((resolve) => {
          answerSave = () =>
            resolve({ page: at(2, [{ ...hero, props: input.props ?? {} }, text]), sectionId });
        }),
    );
    let answerMove: (() => void) | undefined;
    const moveSection = vi.fn<PageSessionApi["moveSection"]>(
      (_s, _p, sectionId, revision) =>
        new Promise((resolve) => {
          answerMove = () => resolve({ page: at(revision + 1, [text, hero]), sectionId });
        }),
    );
    const session = sessionWith({
      getPage: vi.fn(async () => at(1, [hero, text])),
      updateSection,
      moveSection,
    });
    await session.load();

    session.edit("hero-1", { props: { heading: "New heading" } });
    const saving = session.flush();
    await vi.waitFor(() => expect(answerSave).toBeDefined());
    session.move("text-1", 0);
    answerSave?.();
    await vi.waitFor(() => expect(answerMove).toBeDefined());

    expect(session.getState().sections.map((s) => s.id)).toEqual(["text-1", "hero-1"]);
    answerMove?.();
    await saving;
    expect(moveSection).toHaveBeenCalledWith("site-1", "page-1", "text-1", 2, 0);
    expect(session.getState().sections.map((s) => s.id)).toEqual(["text-1", "hero-1"]);
  });

  it.each([
    { failure: new ApiError(404, "not_found", "Page not found"), code: "not_found" },
    { failure: new TypeError("Failed to fetch"), code: "network" },
  ])(
    "reports a page that could not be loaded as $code and loads it on another try",
    async ({ failure, code }) => {
      const getPage = vi
        .fn<PageSessionApi["getPage"]>()
        .mockRejectedValueOnce(failure)
        .mockResolvedValueOnce(page(1, { heading: "Old heading" }));
      const session = sessionWith({ getPage });

      await session.load();
      expect(session.getState()).toMatchObject({ status: "error", loadError: code });

      await session.load();
      expect(session.getState()).toMatchObject({ status: "saved", loadError: null });
    },
  );

  it("reports a closing session whose last save fails as unsaved to a flush of every session", async () => {
    vi.resetModules();
    const { PageSession, flushPageSessions } = await import("./page-session");
    const session = new PageSession({
      api: {
        getPage: vi.fn(async () => page(1, { heading: "Old heading" })),
        updateSection: vi.fn(async () => {
          throw new ApiError(500, "internal_error", "Failed");
        }),
        addSection: vi.fn(),
        moveSection: vi.fn(),
        duplicateSection: vi.fn(),
        removeSection: vi.fn(),
      },
      siteId: "site-closing",
      pageId: "page-1",
      validate: () => ({}),
      issueErrors: () => ({}),
      onConflict: vi.fn(),
    });
    await session.load();
    session.edit("hero-1", { props: { heading: "New heading" } });

    const closed = session.close();
    const everythingSaved = flushPageSessions();
    await closed;

    expect(await everythingSaved).toBe(false);
  });
});
