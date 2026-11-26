import type { DraftResult } from "../api/types";
import { type ChromeKey, type ChromeState, chromeKeys, existingChromeStore } from "./chrome-store";
import { pageSessionsClosed } from "./page-session";

/** A header or footer edit that keeps a publish from going ahead. */
export type PublishBlocker = { key: ChromeKey; kind: "unsaved" | "conflict" };

export type PreparedPublish =
  | { kind: "blocked"; blockers: PublishBlocker[] }
  | { kind: "ready"; draft: DraftResult };

export function chromeBlockers(state: ChromeState): PublishBlocker[] {
  return chromeKeys.flatMap((key): PublishBlocker[] => {
    if (state.conflicts[key]) return [{ key, kind: "conflict" }];
    if (state.edits[key]) return [{ key, kind: "unsaved" }];
    return [];
  });
}

/**
 * Saves what is pending for the site and loads the draft to publish. A header or footer
 * edit the server has not stored blocks it, so the owner never publishes without it.
 */
export async function preparePublish(
  siteId: string,
  deps: { getDraft: (siteId: string) => Promise<DraftResult>; beforeOpen?: () => Promise<void> },
): Promise<PreparedPublish> {
  await deps.beforeOpen?.();
  await pageSessionsClosed(siteId);
  const store = existingChromeStore(siteId);
  if (store) {
    await store.flush();
    const blockers = chromeBlockers(store.getState());
    if (blockers.length > 0) return { kind: "blocked", blockers };
  }
  return { kind: "ready", draft: await deps.getDraft(siteId) };
}
