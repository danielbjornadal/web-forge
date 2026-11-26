import { flushChromeStores } from "../editor/chrome-store";
import { flushPageSessions } from "../editor/page-session";

/**
 * Saves every open page and every header and footer edit before signing out. True when
 * everything is stored; false when something could not be, and the owner should be asked.
 */
export async function saveBeforeSignOut(): Promise<boolean> {
  const [pages, chrome] = await Promise.all([flushPageSessions(), flushChromeStores()]);
  return pages && chrome;
}
