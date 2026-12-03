import type { RenderContextValue } from "@forge/kit";
import type { Issue, SiteDocument } from "@forge/schema";
import { type Template, templateById, templates } from "@forge/sections";
import { type Context, Hono } from "hono";
import { requestId } from "hono/request-id";
import type { SiteAssets } from "./assets";
import { type FormSettings, receiveFormPost } from "./forms/route";
import { signFormToken } from "./forms/token";
import { contentSecurityPolicy, htmlHeaders } from "./headers";
import type { Logger } from "./logger";
import { serveMedia } from "./media";
import { checkReadiness, type ReadinessCheck } from "./readiness";
import { redactPath } from "./redact";
import { type ErrorStatus, errorPage } from "./render/errors";
import { escapeHtml } from "./render/html";
import { notFoundPage, pageHasForm, renderPage } from "./render/page";
import { type SiteUrls, sitePath } from "./render/urls";
import { routePath } from "./routing";
import type { DocumentSource, HostResolver, LiveContent, MediaStore } from "./sources";

const READINESS_TIMEOUT_MS = 2000;
const hostPattern = /^[a-z0-9.-]{1,253}$/;
const previewPath = /^\/_preview\/([A-Za-z0-9._~-]{16,512})(\/.*)?$/;
const mediaPath = /^\/_media\/([^/]+)\/([^/]+)$/;
const formPath = /^\/_forge\/forms\/([A-Za-z0-9_-]{1,64})$/;
const previewFormPath = /^\/_preview\/[^/]+\/_forge\/forms\/[^/]+$/;

export type AppEnv = { Variables: { requestId: string; logger: Logger } };

/** What the app needs from outside. `main.tsx` builds the real ones; tests pass their own. */
export type AppDeps = {
  logger: Logger;
  hosts: HostResolver;
  documents: DocumentSource;
  /** The live content of published documents with data sources; absent, they are served as published. */
  live?: LiveContent;
  media: MediaStore;
  assets: SiteAssets;
  readiness: Record<string, ReadinessCheck>;
  /** Hostname of draft previews: `/_preview/<token>/…`. */
  previewHost: string;
  /** Domain of the hostnames of sites without a primary domain; a claimed site's own is `<slug>.<sitesDomain>`. */
  sitesDomain: string;
  /** Origin allowed to frame previews. */
  studioOrigin: string;
  /** Canonical and social addresses use https instead of the request's scheme. */
  https: boolean;
  /** Contact form posts: their signing secret, the API they go to, and Turnstile. */
  forms: FormSettings;
  now?: () => Date;
};

type Ctx = Context<AppEnv>;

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
    fonts: deps.assets.fonts,
  };
  const assetsByPath = new Map(
    [
      deps.assets.stylesheet,
      deps.assets.script,
      deps.assets.previewScript,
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

  /** A page, a redirect or the site's not-found page for a request path. */
  function respondWithPage(
    c: Ctx,
    input: {
      document: SiteDocument;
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
    const route = routePath(input.document, input.requestPath, (path) =>
      sitePath(input.urls, path),
    );
    if (route.kind === "redirect") return c.redirect(route.location, route.status);
    const page =
      route.kind === "page" ? route.page : notFoundPage(input.document, input.requestPath);
    const noindex = input.noindex || Boolean(page.noindex);
    const body = renderPage({
      document: input.document,
      page,
      template: input.template,
      mode: input.mode,
      urls: input.urls,
      noindex,
      issues: input.issues,
      assets: assetUrls,
      studioOrigin: deps.studioOrigin,
      now: now(),
      form: input.form,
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

    const media = mediaPath.exec(rest);
    if (media?.[1] && media[2])
      return serveMedia(deps.media, result.document, decodeSegment(media[1]), media[2], {
        published: false,
        range: c.req.header("range"),
      });

    const override = c.req.query("template");
    const useOverride = override !== undefined && Object.hasOwn(templates, override);
    const template = useOverride
      ? templateById(override)
      : templateById(result.document.site.templateId);
    return respondWithPage(c, {
      document: result.document,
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
      headers: previewHeaders,
      form: formContext(result.siteId),
    });
  }

  app.all("*", async (c) => {
    const url = new URL(c.req.url);
    const path = url.pathname;
    const formPost = c.req.method === "POST" ? formPath.exec(path) : null;
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && !formPost) {
      if (c.req.method === "POST" && previewFormPath.test(path)) return errorResponse(403);
      return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    const host = requestHost(c);
    if (!host) return errorResponse(404);
    if (host.hostname === deps.previewHost)
      return formPost ? errorResponse(403, previewHeaders) : preview(c, path);

    const resolved = await deps.hosts.resolve(host.hostname);
    if (!resolved) return errorResponse(404);
    const { site, via } = resolved;
    if (site.status === "archived") return errorResponse(410);

    const primary = await deps.hosts.primaryHostname(site.id);
    const canonical =
      primary ??
      (site.status === "claimed" && via !== "domain" ? `${site.slug}.${deps.sitesDomain}` : null);
    const scheme = deps.https ? "https:" : url.protocol;
    const port = deps.https ? "" : (/:\d{1,5}$/.exec(host.host)?.[0] ?? "");
    const origin = canonical ? `${scheme}//${canonical}${port}` : `${scheme}//${host.host}`;
    if (
      !formPost &&
      canonical &&
      canonical !== host.hostname &&
      (via === "domain" || site.status === "claimed")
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
    if (formPost?.[1])
      return receiveFormPost(c, {
        siteId: site.id,
        snapshotId: site.publishedSnapshotId,
        document,
        sectionId: formPost[1],
        settings: deps.forms,
        now: now(),
        errorResponse,
      });

    const noindex = !(site.status === "claimed" && via === "domain");
    const urls: SiteUrls = { origin, basePath: "", linkQuery: "" };

    if (path === "/favicon.ico") return c.text("Not found", 404);
    if (path === "/robots.txt") {
      const body = noindex
        ? "User-agent: *\nDisallow: /\n"
        : `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`;
      return c.text(body, 200, { "Cache-Control": "public, max-age=300" });
    }
    if (path === "/sitemap.xml") {
      const entries = document.pages
        .filter((page) => !page.noindex)
        .map(
          (page) => `<url><loc>${escapeHtml(`${origin}${sitePath(urls, page.path)}`)}</loc></url>`,
        );
      const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</urlset>\n`;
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
    const shown = overlay
      ? {
          ...document,
          data: { ...document.data, ...overlay.data },
          rendered: { ...document.rendered, ...overlay.rendered },
        }
      : document;
    const sent = c.req.query("sent");
    return respondWithPage(c, {
      document: shown,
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
