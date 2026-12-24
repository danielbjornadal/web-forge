import type { RendererSite } from "@forge/db/renderer";
import type { DataValues, Issue, Reviews, SiteDocument } from "@forge/schema";

export type { RendererSite };

/** How a request's hostname led to its site. */
export type ResolvedHost = {
  site: RendererSite;
  /** `domain`: an active row in `domains`; `preview-token`: `<slug>-<token>.<sites domain>`; `slug`: `<slug>.<sites domain>`. */
  via: "domain" | "preview-token" | "slug";
};

export interface HostResolver {
  /** The site a hostname (lowercase, without port) belongs to; null for unknown hostnames. */
  resolve(hostname: string): Promise<ResolvedHost | null>;
  /** The hostname of the site's active primary domain, if it has one. */
  primaryHostname(siteId: string): Promise<string | null>;
}

export type PreviewResult =
  | {
      ok: true;
      siteId: string;
      document: SiteDocument;
      issues: Issue[];
      reviews?: Reviews | undefined;
    }
  | { ok: false; reason: "invalid_token" | "unavailable" };

export interface DocumentSource {
  /** The document of the site's published snapshot; null when nothing is published. */
  published(site: RendererSite): Promise<SiteDocument | null>;
  /** The draft document behind a preview token. */
  preview(token: string): Promise<PreviewResult>;
}

/**
 * What changes on a published page without a publish: the values of its data sources, the HTML
 * of the custom sections that read them, and the comments its reviews sections show.
 */
export type LiveOverlay = {
  data: DataValues;
  rendered: Record<string, string>;
  reviews?: Reviews | undefined;
};

export interface LiveContent {
  /** The live content of a site's published document; null when it has no data sources and no reviews section, or none is known yet. */
  overlay(site: RendererSite, document: SiteDocument): Promise<LiveOverlay | null>;
}

export type MediaObject =
  | {
      kind: "found";
      body: ReadableStream<Uint8Array>;
      contentLength?: number;
      /** Set for a partial answer to a `Range` request. */
      contentRange?: string;
      etag?: string;
    }
  | { kind: "missing" }
  | { kind: "unsatisfiable-range" };

export interface MediaStore {
  /** Streams an object of the media bucket, or the byte range `range` (`bytes=0-1023`) of it. */
  get(key: string, range?: string): Promise<MediaObject>;
}
