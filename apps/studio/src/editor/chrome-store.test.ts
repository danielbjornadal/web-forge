import type { Section } from "@forge/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { SiteView } from "../api/types";
import { saveBeforeSignOut } from "../auth/sign-out";
import { type ChromeStore, chromeStore, dropChromeStores } from "./chrome-store";
import { preparePublish } from "./publish-check";
import type { SettingsApi } from "./settings-save";

const header = (heading: string, tagline = "Old tagline", id = "header-1"): Section => ({
  id,
  type: "header",
  props: { heading, tagline },
});

const site = (draftRevision: number, settings: Record<string, unknown> = {}) =>
  ({ id: "site-1", draftRevision, settings }) as unknown as SiteView;

const failure = () => new ApiError(500, "internal", "Something went wrong");
const conflict = () => new ApiError(409, "revision_conflict", "The draft changed");

function openStore(api: Partial<SettingsApi>, canSave = true): ChromeStore {
  const store = chromeStore("site-1", {
    api: { getSite: vi.fn(), updateSettings: vi.fn(), ...api },
    canSave: () => canSave,
    setSite: vi.fn(),
  });
  store.observe(site(1, { header: header("Old heading") }));
  return store;
}

const headingOf = (settings: Record<string, unknown>) => (settings.header as Section).props.heading;

describe("ChromeStore", () => {
  afterEach(() => {
    dropChromeStores();
  });

  it("keeps an edit whose save failed when the editor closes, and sends it again from the next editor", async () => {
    const updateSettings = vi
      .fn<SettingsApi["updateSettings"]>()
      .mockRejectedValueOnce(failure())
      .mockImplementation(async (_id, revision, settings) => site(revision + 1, settings));
    const store = openStore({ updateSettings });
    const unsubscribe = store.subscribe(() => {});
    store.edit("header", header("My heading"));
    await store.flush();
    unsubscribe();

    const reopened = openStore({ updateSettings: vi.fn() });
    expect(reopened).toBe(store);
    expect(reopened.getState()).toMatchObject({
      edits: { header: { props: { heading: "My heading" } } },
      failed: { header: true },
    });
    await reopened.flush();

    expect(updateSettings.mock.calls.map(([, , settings]) => headingOf(settings))).toEqual([
      "My heading",
      "My heading",
    ]);
    expect(reopened.getState()).toMatchObject({ edits: {}, failed: {} });
  });

  it.each<[string, Partial<SettingsApi>, "unsaved" | "conflict"]>([
    [
      "could not be saved",
      { updateSettings: vi.fn(async () => Promise.reject(failure())) },
      "unsaved",
    ],
    [
      "is in conflict",
      {
        updateSettings: vi.fn(async () => Promise.reject(conflict())),
        getSite: vi.fn(async () => site(2, { header: header("Their heading") })),
      },
      "conflict",
    ],
  ])(
    "blocks a publish while a header edit %s, without loading the draft",
    async (_case, api, kind) => {
      const store = openStore(api);
      store.edit("header", header("My heading"));
      const getDraft = vi.fn();

      const prepared = await preparePublish("site-1", { getDraft });

      expect(prepared).toEqual({ kind: "blocked", blockers: [{ key: "header", kind }] });
      expect(getDraft).not.toHaveBeenCalled();
    },
  );

  it("refuses Use theirs while Keep my version is being saved, and applies it once that save failed", async () => {
    let failKeep: () => void = () => {};
    const updateSettings = vi
      .fn<SettingsApi["updateSettings"]>()
      .mockRejectedValueOnce(conflict())
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            failKeep = () => reject(failure());
          }),
      );
    const getSite = vi.fn(async () => site(2, { header: header("Their heading") }));
    const store = openStore({ updateSettings, getSite });
    store.edit("header", header("My heading"));
    await store.flush();

    expect(store.keepMine("header")).toBe(true);
    await vi.waitFor(() => expect(store.getState().saving).toBe("header"));
    expect(await store.takeTheirs("header")).toBe(false);
    expect(store.getState().edits.header).toBeDefined();

    failKeep();
    await store.flush();
    expect(store.getState().conflicts.header).toBeDefined();
    expect(await store.takeTheirs("header")).toBe(true);

    expect(store.getState()).toMatchObject({ edits: {}, conflicts: {} });
    expect(getSite).toHaveBeenCalledTimes(2);
  });

  it.each<
    [string, Section, (store: ChromeStore) => unknown, { heading: unknown; tagline: unknown }[]]
  >([
    [
      "another field",
      header("Old heading", "Their tagline"),
      () => {},
      [
        { heading: "My heading", tagline: "Old tagline" },
        { heading: "My heading", tagline: "Their tagline" },
      ],
    ],
    [
      "the same field, and the owner keeps their version",
      header("Their heading"),
      (store) => store.keepMine("header"),
      [
        { heading: "My heading", tagline: "Old tagline" },
        { heading: "My heading", tagline: "Old tagline" },
      ],
    ],
    [
      "the whole section, and the owner takes theirs",
      header("Their heading", "Their tagline", "header-2"),
      (store) => store.takeTheirs("header"),
      [{ heading: "My heading", tagline: "Old tagline" }],
    ],
  ])(
    "keeps a header edit when someone else changed %s, until it is stored or the owner drops it",
    async (_case, theirs, choose, expected) => {
      const sent: { heading: unknown; tagline: unknown; revision: number }[] = [];
      const updateSettings = vi.fn<SettingsApi["updateSettings"]>(
        async (_id, revision, settings) => {
          const { heading, tagline } = (settings.header as Section).props;
          sent.push({ heading, tagline, revision });
          if (revision === 1) throw conflict();
          return site(revision + 1, settings);
        },
      );
      const store = openStore({
        updateSettings,
        getSite: vi.fn(async () => site(2, { header: theirs })),
      });

      store.edit("header", header("My heading"));
      await store.flush();
      if (store.getState().conflicts.header)
        expect(store.getState().edits.header?.props.heading).toBe("My heading");
      await choose(store);
      await store.flush();

      expect(sent.map(({ heading, tagline }) => ({ heading, tagline }))).toEqual(expected);
      expect(sent.slice(1).every((s) => s.revision === 2)).toBe(true);
      expect(store.getState()).toMatchObject({ edits: {}, conflicts: {} });
    },
  );

  it.each([
    {
      edit: "a header edit waiting for its pause",
      canSave: true,
      sent: ["My heading"],
      saved: true,
    },
    { edit: "a header edit that cannot be saved", canSave: false, sent: [], saved: false },
  ])(
    "before signing out saves $edit, and asks when it could not",
    async ({ canSave, sent, saved }) => {
      const updateSettings = vi.fn<SettingsApi["updateSettings"]>(async (_id, revision, settings) =>
        site(revision + 1, settings),
      );
      const store = openStore({ updateSettings }, canSave);
      store.edit("header", header("My heading"));

      expect(await saveBeforeSignOut()).toBe(saved);
      expect(updateSettings.mock.calls.map(([, , settings]) => headingOf(settings))).toEqual(sent);
    },
  );
});
