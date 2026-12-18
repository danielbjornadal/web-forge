import type { Database } from "@forge/db";
import type { Logger } from "../logger";
import type { ScreenshotSettings } from "../mcp/screenshot";
import type { CustomHostnames } from "./cloudflare";
import type { ManagedDns } from "./cloudflare-dns";
import type { CustomSectionRuntime } from "./custom-render";
import type { DataFetcher } from "./data/fetcher";
import type { Mailer } from "./forms/mailer";
import type { UrlFetchTransport } from "./media/fetch-url";
import type { MediaStorage } from "./media/storage";
import type { ActionLimiter } from "./rate-limit";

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

export type DomainSettings = {
  /** No domain may be one of these or under one: the hostnames of the Studio, the previews and MCP, the CNAME target and `DOMAINS_RESERVED`. */
  reservedDomains: readonly string[];
  /** Cloudflare for SaaS, for customers' hostnames; null when it is not configured. */
  cloudflare: CustomHostnames | null;
  /** DNS records in the forge's own Cloudflare zones; null when it is not configured. With neither, domains can be listed but not added. */
  managedDns: ManagedDns | null;
  /** The TXT records of a hostname, as `resolveTxt` of `node:dns` answers them; tests replace it. */
  resolveTxt: (hostname: string) => Promise<string[][]>;
};

export type BookingSettings = {
  /** Days a customer is kept after their last booking, note or change. */
  retentionDays: number;
  /** The renderer's address for sites: the links in booking e-mails lead to their pages. */
  sitesBaseUrl: string;
  /** Key of the HMAC that signs the links customers see and cancel their booking with. */
  linkSecret: string;
  /** Website bookings accepted per visitor and site in 10 minutes, and per site in an hour. */
  rateLimits: { perIp: number; perSite: number };
};

export type SiteAddressSettings = {
  /** The sites domain, the host of `SITES_BASE_URL`: a claimed site answers on `<slug>.<domain>`. */
  domain: string;
  /** A site's address on the sites domain, `{hostLabel}` filled in from the site: `https://{hostLabel}.<domain>`. */
  urlTemplate: string;
  /** Slugs no site may have besides the built-in ones: `SITES_RESERVED_SLUGS` and the labels of the forge's own hostnames under the sites domain. */
  reservedSlugs: readonly string[];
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
  sites: SiteAddressSettings;
  preview: { signingSecret: string; baseUrl: string };
  /** The Studio, where claim and invite links lead: `<url>/claim#<token>`, `<url>/invite#<token>`. */
  studio: { url: string };
  media: MediaSettings;
  /** The custom-section sandbox and the cache of its renders. */
  customSections: CustomSectionRuntime;
  /** Reads the sites' data sources and keeps their values. */
  data: DataFetcher;
  domains: DomainSettings;
  /** E-mail to the business, its employees and its customers. */
  mailer: Mailer;
  bookings: BookingSettings;
  /** The screenshot service, for the sites' thumbnails; null without `SCREENSHOT_TOKEN`. */
  screenshot: ScreenshotSettings | null;
  /** DNS and HTTP used by imports by URL; tests replace them. */
  fetchTransport?: UrlFetchTransport;
  /** How often each principal may do the costly actions; absent, as often as it likes (the CLI, tests). */
  limits?: ActionLimiter;
};
