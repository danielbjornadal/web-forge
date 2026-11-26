import type { Database } from "@forge/db";
import type { Logger } from "../logger";
import type { CustomSectionRuntime } from "./custom-render";
import type { UrlFetchTransport } from "./media/fetch-url";
import type { MediaStorage } from "./media/storage";

export type Clock = { now(): Date };

export const systemClock: Clock = { now: () => new Date() };

/** The templates sites may use. The renderer implements them; the API only checks the id. */
export type TemplateRegistry = { ids: readonly string[] };

export const knownTemplates: TemplateRegistry = { ids: ["classic", "modern"] };

export type MediaKindLimits = { image: number; document: number; audio: number; video: number };

export type MediaSettings = {
  /** Largest accepted file per media kind, in bytes. */
  maxBytes: MediaKindLimits;
  /** Largest accepted image, in pixels (width × height × frames). */
  maxImagePixels: number;
  fetch: {
    timeoutMs: number;
    /** Ports besides 80 and 443 that imports by URL may connect to. */
    extraPorts: readonly number[];
    /** Skips the private-address check. Accepted only when NODE_ENV is test. */
    allowPrivate: boolean;
  };
};

/**
 * What the services need. Routes, MCP tools and the Studio build one of these
 * and pass it, with the principal, to every service call.
 */
export type ServiceDeps = {
  db: Database;
  storage: MediaStorage;
  logger: Logger;
  clock: Clock;
  templates: TemplateRegistry;
  preview: { signingSecret: string; baseUrl: string };
  /** The Studio, where claim links lead: `<url>/claim/<token>`. */
  studio: { url: string };
  media: MediaSettings;
  /** The custom-section sandbox and the cache of its renders. */
  customSections: CustomSectionRuntime;
  /** DNS and HTTP used by imports by URL; tests replace them. */
  fetchTransport?: UrlFetchTransport;
};
