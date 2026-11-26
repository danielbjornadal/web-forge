import { isApiError } from "../api/client";
import type { SettingsPatch } from "../api/endpoints";
import type { SiteView } from "../api/types";
import { deepEqual } from "./values";

export type SettingsApi = {
  getSite(siteId: string): Promise<SiteView>;
  updateSettings(
    siteId: string,
    draftRevision: number,
    settings: Record<string, unknown>,
  ): Promise<SiteView>;
};

/** Someone else changed settings the owner was editing; `site` is what is stored now. */
export class SettingsConflict extends Error {
  constructor(
    readonly site: SiteView,
    readonly keys: string[],
  ) {
    super("The settings changed meanwhile");
    this.name = "SettingsConflict";
  }
}

const MAX_ATTEMPTS = 4;

/**
 * Saves top-level settings edited from `base`. Every draft change moves the site's
 * `draftRevision`, so a conflict reloads the site and saves again when nobody else
 * changed the keys being saved; otherwise it throws `SettingsConflict`.
 */
export async function saveSettings(
  api: SettingsApi,
  base: SiteView,
  patch: SettingsPatch,
): Promise<SiteView> {
  let revision = base.draftRevision;
  for (let attempt = 1; ; attempt++) {
    try {
      return await api.updateSettings(base.id, revision, patch as Record<string, unknown>);
    } catch (error) {
      if (!isApiError(error, "revision_conflict") || attempt >= MAX_ATTEMPTS) throw error;
      const latest = await api.getSite(base.id);
      const settings = latest.settings as Record<string, unknown>;
      const before = base.settings as Record<string, unknown>;
      const changed = Object.keys(patch).filter((key) => !deepEqual(settings[key], before[key]));
      if (changed.length > 0) throw new SettingsConflict(latest, changed);
      revision = latest.draftRevision;
    }
  }
}
