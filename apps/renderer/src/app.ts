import { addressKey, tokenBuckets } from "@forge/config/rate-limit";
import { isLive } from "@forge/db/renderer";
import type { RenderContextValue } from "@forge/kit";
import {
  type Issue,
  localeOfPrefix,
  type Reviews,
  type SiteDocument,
  type SiteLocale,
  siteLanguages,
} from "@forge/schema";
import { type Template, templateById, templates } from "@forge/sections";
import { type Context, Hono } from "hono";
import { requestId } from "hono/request-id";
import type { SiteAssets } from "./assets";
import {
  type BookingAction,
  type BookingSettings,
  bookingRequest,
  isLinkAction,
  previewBookingRequest,
} from "./booking/route";
import { clientIp, crossOriginPost, type FormSettings, receiveFormPost } from "./forms/route";
import { signFormToken } from "./forms/token";
import { contentSecurityPolicy, htmlHeaders } from "./headers";
import type { Logger } from "./logger";
import { serveMedia, serveSiteFile } from "./media";
import { checkReadiness, type ReadinessCheck } from "./readiness";
import { redactPath } from "./redact";
import { type ErrorStatus, errorPage } from "./render/errors";
import { escapeHtml } from "./render/html";
import { inLanguage, languageOfPath, pageLanguages } from "./render/languages";
import { notFoundPage, pageHasForm, renderPage } from "./render/page";
import { faviconMedia } from "./render/seo";
import { bookingPath, mediaPath as mediaFilePath, type SiteUrls, sitePath } from "./render/urls";
import { routePath } from "./routing";
import type { DocumentSource, HostResolver, LiveContent, LiveOverlay, MediaStore } from "./sources";

const READINESS_TIMEOUT_MS = 2000;
const hostPattern = /^[a-z0-9.-]{1,253}$/;
const previewPath = /^\/_preview\/([A-Za-z0-9._~-]{16,512})(\/.*)?$/;
const mediaPath = /^\/_media\/([^/]+)\/([^/]+)$/;
const formPath = /^(?:\/([a-z]{2}))?\/_forge\/forms\/([A-Za-z0-9_-]{1,64})$/;
const previewFormPath = /^\/_preview\/[^/]+(?:\/[a-z]{2})?\/_forge\/forms\/[^/]+$/;
const bookingRequestPath =
  /^(?:\/([a-z]{2}))?\/_forge\/booking\/([A-Za-z0-9_-]{1,64})(?:\/(slots|manage|cancel|feedback|stop-feedback))?$/;
const previewBookingPath = /^\/_preview\/[^/]+(?:\/[a-z]{2})?\/_forge\/booking\//;
/** The requests that go on to the API: contact form posts and the booking sections' requests. */
const forwardedPath = /^(?:\/_preview\/[^/]+)?(?:\/[a-z]{2})?\/_forge\/(?:forms|booking)\//;
/** Forwarded requests of one visitor per minute, over every site. */
const FORWARDED_PER_MINUTE = 300;
const draftBookingPath = /^(?:\/[a-z]{2})?\/_forge\/booking\/([A-Za-z0-9_-]{1,64})(\/slots)?$/;

export type AppEnv = { Variables: { requestId: string; logger: Logger } };

const noStoreHeaders = { Allow: "GET, POST", "Cache-Control": "no-store" };

/** What a request to a booking path asks for, or null for a method the path does not take. */
function bookingActionOf(method: string, sub: string | undefined): BookingAction | null {
  if (method === "POST") return sub === undefined ? "book" : isLinkAction(sub) ? sub : null;
  if (method === "GET" || method === "HEAD")
    return sub === undefined ? "info" : sub === "slots" ? "slots" : null;
  return null;
}

/** What the app needs from outside. `main.tsx` builds the real ones; tests pass their own. */
export type AppDeps = {
  logger: Logger;
  hosts: HostResolver;
  documents: DocumentSource;
  /** The live content of published documents with data sources or reviews; absent, they are served as published. */
  live?: LiveContent;
  media: MediaStore;
  assets: SiteAssets;
  readiness: Record<string, ReadinessCheck>;
  /** Hostname of draft previews: `/_preview/<token>/…`. */
  previewHost: string;
  /** Domain of the hostnames of sites without a primary domain; a live site's own is `<slug>.<sitesDomain>`. */
  sitesDomain: string;
  /** Origin allowed to frame previews. */
  studioOrigin: string;
  /** Canonical and social addresses use https instead of the request's scheme. */
  https: boolean;
  /** Contact form posts: their signing secret, the API they go to, and Turnstile. */
  forms: FormSettings;
  /** Booking sections' requests, which go to the API; without it, published sites take no bookings. */
  bookings?: BookingSettings;
  now?: () => Date;
};

type Ctx = Context<AppEnv>;

/**
 * The document with the live values of its data sources and the live HTML of the custom
 * sections that read them. In a further language, a section with HTML of its own in that
 * language keeps it, since the live HTML is the main language's.
 */
function withOverlay(
  document: SiteDocument,
  overlay: LiveOverlay | null | undefined,
  own: Readonly<Record<string, string>> | undefined,
): SiteDocument {
  if (!overlay) return document;
  const live = own
    ? Object.fromEntries(Object.entries(overlay.rendered).filter(([id]) => !Object.hasOwn(own, id)))
    : overlay.rendered;
  return {
    ...document,
    data: { ...document.data, ...overlay.data },
    rendered: { ...document.rendered, ...live },
  };
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function html(status: number, body: string, headers: Record<string, string>): Response {
  return new Response(body, { status, headers });
}

/** Lowercase hostname and the host as sent (with port), or null for a malformed Host header. */
function requestHost(c: Ctx): { hostname: string; host: string } | null {
  const host = (c.req.header("host") ?? "").trim().toLowerCase();
  const hostname = host.replace(/:\d{1,5}$/, "").replace(/\.$/, "");
  return hostPattern.test(hostname) ? { hostname, host } : null;
}

export function createApp(deps: AppDeps) {
  const now = deps.now ?? (() => new Date());
  const publishedHeaders = htmlHeaders({ frameAncestors: "'none'" });
  const turnstileCsp = contentSecurityPolicy({ frameAncestors: "'none'", turnstile: true });
  const previewHeaders = {
    ...htmlHeaders({ frameAncestors: deps.studioOrigin, referrerPolicy: "no-referrer" }),
    "X-Robots-Tag": "noindex, nofollow",
    "Cache-Control": "private, no-store",
  };
  const assetUrls = {
    stylesheet: deps.assets.stylesheet.path,
    script: deps.assets.script.path,
    previewScript: deps.assets.previewScript.path,
    bookingScript: deps.assets.bookingScript.path,
    fonts: deps.assets.fonts,
  };
  const assetsByPath = new Map(
    [
      deps.assets.stylesheet,
      deps.assets.script,
      deps.assets.previewScript,
      deps.assets.bookingScript,
      ...deps.assets.fonts,
    ].map((a) => [a.path, a]),
  );

  const app = new Hono<AppEnv>();
  app.use(requestId({ limitLength: 128 }));
  app.use(async (c, next) => {
    const logger = deps.logger.child({ requestId: c.get("requestId") });
    c.set("logger", logger);
    const started = performance.now();
    await next();
    if (c.req.path === "/_forge/healthz" || c.req.path === "/_forge/readyz") return;
    logger.info(
      {
        method: c.req.method,
        host: c.req.header("host"),
        path: redactPath(c.req.path),
        status: c.res.status,
        ms: Math.round(performance.now() - started),
      },
      "Request",
    );
  });
  app.onError((error, c) => {
    c.get("logger").error({ err: error, path: redactPath(c.req.path) }, "Request failed");
    return html(500, errorPage(500), { ...publishedHeaders, "Cache-Control": "no-store" });
  });

  const errorResponse = (status: ErrorStatus, headers = publishedHeaders) =>
    html(status, errorPage(status), { ...headers, "Cache-Control": "no-store" });

  const formContext = (
    siteId: string,
    result?: "sent" | "error",
  ): NonNullable<RenderContextValue["form"]> => ({
    token: (sectionId) => signFormToken(deps.forms.signingSecret, { siteId, sectionId }, now()),
    ...(result && { result }),
    ...(deps.forms.turnstileSiteKey && { turnstileSiteKey: deps.forms.turnstileSiteKey }),
  });

  const visitors = tokenBuckets({
    burst: FORWARDED_PER_MINUTE,
    windowMs: 60_000,
    now: () => now().getTime(),
  });
  app.use(async (c, next) => {
    if (!forwardedPath.test(c.req.path)) return next();
    const { trustedProxies, clientIpHeader } = deps.forms;
    const visitor = addressKey(clientIp(c, trustedProxies, clientIpHeader)) ?? "unknown";
    const wait = visitors.take(visitor);
    if (wait === null) return next();
    return c.json({ ok: false, code: "rate_limited" }, 429, {
      "Cache-Control": "no-store",
      "Retry-After": String(Math.ceil(wait / 1000)),
    });
  });

  app.get("/_forge/healthz", (c) => c.json({ status: "ok" }));
  app.get("/_forge/readyz", async (c) => {
    const report = await checkReadiness(deps.readiness, READINESS_TIMEOUT_MS);
    for (const [check, err] of Object.entries(report.failures))
      c.get("logger").warn({ check, err }, "Readiness check failed");
    return c.json(
      { status: report.ready ? "ready" : "not_ready", checks: report.checks },
      report.ready ? 200 : 503,
    );
  });

  app.get("/_forge/assets/:file", (c) => {
    const asset = assetsByPath.get(c.req.path);
    if (!asset) return c.text("Not found", 404);
    return c.body(asset.body, 200, {
      "Content-Type": asset.contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    });
  });

  /**
   * A page, a redirect or the site's not-found page for a request path, in the language its
   * prefix names among the `served` ones, else in the main language.
   */
  function respondWithPage(
    c: Ctx,
    input: {
      /** The document in its main language. */
      document: SiteDocument;
      /** The further languages to serve under their prefixes. */
      served: readonly SiteLocale[];
      /** What changed on the published page since it was published, from its data sources and reviews. */
      overlay?: LiveOverlay | null | undefined;
      /** The comments of customers a draft's reviews sections show; a published page's come with its overlay. */
      reviews?: Reviews | undefined;
      template: Template;
      urls: SiteUrls;
      requestPath: string;
      mode: "published" | "preview";
      noindex: boolean;
      issues?: Issue[];
      headers: Record<string, string>;
      form: NonNullable<RenderContextValue["form"]>;
    },
  ): Response {
    const { locale, rest } = languageOfPath(input.requestPath, input.served);
    const translated = locale ? inLanguage(input.document, locale) : input.document;
    const own = locale ? input.document.translations?.[locale]?.rendered : undefined;
    const document = withOverlay(translated, input.overlay, own);
    const urls: SiteUrls = { ...input.urls, locale };
    const route = routePath(document, rest, (path) => sitePath(urls, path));
    if (route.kind === "redirect") return c.redirect(route.location, route.status);
    const page = route.kind === "page" ? route.page : notFoundPage(document, rest);
    const noindex = input.noindex || Boolean(page.noindex);
    const body = renderPage({
      document,
      page,
      template: input.template,
      mode: input.mode,
      urls,
      noindex,
      issues: input.issues,
      assets: assetUrls,
      studioOrigin: deps.studioOrigin,
      now: now(),
      form: input.form,
      reviews: input.overlay?.reviews ?? input.reviews,
      languages: pageLanguages(input.document, input.served, page.id, locale, input.urls),
      ...(deps.bookings && {
        booking: { action: (sectionId: string) => bookingPath(urls, sectionId) },
      }),
    });
    const headers: Record<string, string> = { ...input.headers };
    if (input.mode === "published" && input.form.turnstileSiteKey && pageHasForm(page))
      headers["Content-Security-Policy"] = turnstileCsp;
    if (noindex) headers["X-Robots-Tag"] = "noindex, nofollow";
    if (!headers["Cache-Control"]) headers["Cache-Control"] = "public, max-age=60";
    return html(route.kind === "page" ? 200 : 404, body, headers);
  }

  async function preview(c: Ctx, path: string): Promise<Response> {
    const match = previewPath.exec(path);
    if (!match?.[1]) return errorResponse(404, previewHeaders);
    const token = match[1];
    const rest = match[2] ?? "/";
    const result = await deps.documents.preview(token);
    if (!result.ok)
      return errorResponse(result.reason === "invalid_token" ? 404 : 503, previewHeaders);

    const bookingRead = draftBookingPath.exec(rest);
    if (bookingRead?.[1])
      return deps.bookings
        ? previewBookingRequest(c, {
            siteId: result.siteId,
            document: result.document,
            sectionId: bookingRead[1],
            action: bookingRead[2] ? "slots" : "info",
            settings: deps.bookings,
          })
        : c.json({ ok: false, code: "closed" }, 404, { "Cache-Control": "no-store" });
    const media = mediaPath.exec(rest);
    if (media?.[1] && media[2])
      return serveMedia(deps.media, result.document, decodeSegment(media[1]), media[2], {
        published: false,
        range: c.req.header("range"),
      });
    const draftFile = await serveSiteFile(deps.media, result.document, rest, { published: false });
    if (draftFile) {
      draftFile.headers.set("X-Robots-Tag", "noindex, nofollow");
      draftFile.headers.set("Referrer-Policy", "no-referrer");
      return draftFile;
    }

    const override = c.req.query("template");
    const useOverride = override !== undefined && Object.hasOwn(templates, override);
    const template = useOverride
      ? templateById(override)
      : templateById(result.document.site.templateId);
    return respondWithPage(c, {
      document: result.document,
      served: siteLanguages(result.document, "preview"),
      template,
      urls: {
        origin: deps.https ? `https://${deps.previewHost}` : new URL(c.req.url).origin,
        basePath: `/_preview/${token}`,
        linkQuery: useOverride ? `?template=${encodeURIComponent(override)}` : "",
      },
      requestPath: rest,
      mode: "preview",
      noindex: true,
      issues: result.issues,
      reviews: result.reviews,
      headers: previewHeaders,
      form: formContext(result.siteId),
    });
  }

  app.all("*", async (c) => {
    const url = new URL(c.req.url);
    const path = url.pathname;
    const formPost = c.req.method === "POST" ? formPath.exec(path) : null;
    const booking = bookingRequestPath.exec(path);
    const bookingAction = booking ? bookingActionOf(c.req.method, booking[3]) : null;
    if (booking && !bookingAction)
      return new Response("Method not allowed", { status: 405, headers: noStoreHeaders });
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && !formPost && !bookingAction) {
      if (c.req.method === "POST" && (previewFormPath.test(path) || previewBookingPath.test(path)))
        return errorResponse(403);
      return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    const host = requestHost(c);
    if (!host) return errorResponse(404);
    if (host.hostname === deps.previewHost)
      return formPost || bookingAction ? errorResponse(403, previewHeaders) : preview(c, path);
    if (c.req.method === "POST" && crossOriginPost(c, host.host))
      return bookingAction
        ? c.json({ ok: false, code: "invalid" }, 403, { "Cache-Control": "no-store" })
        : errorResponse(403);

    const resolved = await deps.hosts.resolve(host.hostname);
    if (!resolved) return errorResponse(404);
    const { site, via } = resolved;
    if (site.status === "archived") return errorResponse(410);

    const live = isLive(site);
    const primary = await deps.hosts.primaryHostname(site.id);
    const canonical =
      primary ?? (live && via !== "domain" ? `${site.slug}.${deps.sitesDomain}` : null);
    const scheme = deps.https ? "https:" : url.protocol;
    const port = deps.https ? "" : (/:\d{1,5}$/.exec(host.host)?.[0] ?? "");
    const origin = canonical ? `${scheme}//${canonical}${port}` : `${scheme}//${host.host}`;
    if (
      !formPost &&
      !bookingAction &&
      canonical &&
      canonical !== host.hostname &&
      (via === "domain" || live)
    )
      return new Response(null, {
        status: 301,
        headers: {
          Location: `${origin}${path}${url.search}`,
          "Cache-Control": "public, max-age=3600",
        },
      });

    const document = await deps.documents.published(site);
    if (!document || !site.publishedSnapshotId) return errorResponse(404);
    const served = siteLanguages(document, "published");
    // The language of the page a form or booking section is on.
    const prefix = formPost?.[1] ?? booking?.[1];
    const locale = prefix === undefined ? undefined : localeOfPrefix(prefix);
    if (prefix !== undefined && (!locale || !served.includes(locale))) return errorResponse(404);
    if (formPost?.[2]) {
      return receiveFormPost(c, {
        siteId: site.id,
        snapshotId: site.publishedSnapshotId,
        hostname: host.hostname,
        document: locale ? inLanguage(document, locale) : document,
        locale,
        sectionId: formPost[2],
        settings: deps.forms,
        now: now(),
        errorResponse,
      });
    }
    if (booking?.[2] && bookingAction)
      return deps.bookings
        ? bookingRequest(c, {
            siteId: site.id,
            snapshotId: site.publishedSnapshotId,
            hostname: host.hostname,
            document,
            locale,
            sectionId: booking[2],
            action: bookingAction,
            settings: deps.bookings,
            now: now(),
          })
        : c.json({ ok: false, code: "closed" }, 404, { "Cache-Control": "no-store" });

    const noindex = !(live && via === "domain");
    const urls: SiteUrls = { origin, basePath: "", linkQuery: "" };

    const siteFile = await serveSiteFile(deps.media, document, path, { published: true });
    if (siteFile) return siteFile;
    if (path === "/favicon.ico") {
      const favicon = faviconMedia(document);
      if (!favicon) return c.text("Not found", 404);
      return new Response(null, {
        status: 302,
        headers: {
          Location: mediaFilePath(urls, favicon.id),
          "Cache-Control": "public, max-age=300",
        },
      });
    }
    if (path === "/robots.txt") {
      const body = noindex
        ? "User-agent: *\nDisallow: /\n"
        : `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`;
      return c.text(body, 200, { "Cache-Control": "public, max-age=300" });
    }
    if (path === "/sitemap.xml") {
      const entries = document.pages
        .filter((page) => !page.noindex)
        .flatMap((page) => {
          const languages = pageLanguages(document, served, page.id, undefined, urls);
          if (languages.length === 0)
            return [`<url><loc>${escapeHtml(`${origin}${sitePath(urls, page.path)}`)}</loc></url>`];
          const links = languages
            .map(
              (language) =>
                `<xhtml:link rel="alternate" hreflang="${language.locale}" href="${escapeHtml(language.url)}"/>`,
            )
            .join("");
          return languages.map(
            (language) => `<url><loc>${escapeHtml(language.url)}</loc>${links}</url>`,
          );
        });
      const xhtml = served.length > 0 ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"' : "";
      const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${xhtml}>\n${entries.join("\n")}\n</urlset>\n`;
      return c.body(body, 200, {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=300",
        ...(noindex && { "X-Robots-Tag": "noindex" }),
      });
    }
    const media = mediaPath.exec(path);
    if (media?.[1] && media[2])
      return serveMedia(deps.media, document, decodeSegment(media[1]), media[2], {
        published: true,
        range: c.req.header("range"),
      });

    const overlay = await deps.live?.overlay(site, document);
    const sent = c.req.query("sent");
    return respondWithPage(c, {
      document,
      served,
      overlay,
      template: templateById(document.site.templateId),
      urls,
      requestPath: path,
      mode: "published",
      noindex,
      headers: publishedHeaders,
      form: formContext(site.id, sent === "1" ? "sent" : sent === "error" ? "error" : undefined),
    });
  });

  return app;
}

export type App = ReturnType<typeof createApp>;
