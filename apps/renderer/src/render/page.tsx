import { RenderContext, type RenderContextValue, type ResolvedMedia } from "@forge/kit";
import type { Issue, Page, Reviews, SiteDocument } from "@forge/schema";
import { themeToCss } from "@forge/schema";
import { messages, SitePage, type Template } from "@forge/sections";
import { renderToStaticMarkup } from "react-dom/server";
import { turnstileOrigin } from "../headers";
import { customSectionCss, customSectionMarker, insertCustomSections } from "./custom";
import { type FontFile, fontFaceCss, fontPreloadLinks, fontStackCss } from "./fonts";
import { cssForStyle, escapeHtml } from "./html";
import type { PageLanguage } from "./languages";
import { seoHead } from "./seo";
import { formPath, mediaPath, type SiteUrls, sitePath } from "./urls";

/** `previewScript` is included in preview mode only; `fonts` lists every theme family's files. */
export type AssetUrls = {
  stylesheet: string;
  script: string;
  previewScript: string;
  /** Included on pages with a booking section where its requests are answered. */
  bookingScript: string;
  fonts: readonly FontFile[];
};

export type PageRenderInput = {
  document: SiteDocument;
  page: Page;
  template: Template;
  mode: "published" | "preview";
  urls: SiteUrls;
  noindex: boolean;
  /** Problems of a draft, listed in a banner in preview. */
  issues?: Issue[];
  assets: AssetUrls;
  /** The Studio's origin, which the preview script talks to; used in preview mode. */
  studioOrigin: string;
  now: Date;
  /** What contact forms on the page need besides their address. */
  form?: NonNullable<RenderContextValue["form"]>;
  /** The page in each of the site's languages; empty or absent for a site in one language. */
  languages?: readonly PageLanguage[];
  /** Where booking sections send their requests; absent where they cannot ask for free times. */
  booking?: NonNullable<RenderContextValue["booking"]>;
  /** The comments of customers for reviews sections. */
  reviews?: Reviews | undefined;
};

/** Whether the page holds a booking section. */
export function pageHasBooking(page: Page): boolean {
  return page.sections.some((section) => section.type === "booking");
}

/** Whether the page holds a form visitors send: a contact section that shows its form, or a booking. */
export function pageHasForm(page: Page): boolean {
  return (
    pageHasBooking(page) ||
    page.sections.some((section) => section.type === "contact" && section.props.showForm !== false)
  );
}

/** Today in Norway as an ISO date. */
export function osloDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Oslo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function createRenderContext(input: PageRenderInput): RenderContextValue {
  const { document, urls } = input;
  const pagePaths = new Map(document.pages.map((page) => [page.id, page.path]));
  const media = new Map(document.media.map((ref) => [ref.id, ref]));
  const resolved = new Map<string, ResolvedMedia>();
  return {
    locale: document.site.locale,
    mode: input.mode,
    resolvePage(pageId) {
      const path = pagePaths.get(pageId);
      return path === undefined ? undefined : sitePath(urls, path);
    },
    resolvePath: (path) => sitePath(urls, path),
    resolveMedia(mediaId) {
      const cached = resolved.get(mediaId);
      if (cached) return cached;
      const ref = media.get(mediaId);
      if (!ref) return undefined;
      const value: ResolvedMedia = { ...ref, url: (variant) => mediaPath(urls, ref.id, variant) };
      resolved.set(mediaId, value);
      return value;
    },
    formAction: (sectionId) => formPath(urls, sectionId),
    ...(input.form && { form: input.form }),
    ...(input.languages &&
      input.languages.length > 1 && {
        languages: input.languages.map(({ locale, name, href, current }) => ({
          locale,
          name,
          href,
          current,
        })),
      }),
    ...(input.booking && { booking: input.booking }),
    ...(input.reviews && { reviews: input.reviews }),
    currentPath: input.page.path,
    today: osloDate(input.now),
    renderedAt: input.now.getTime(),
    site: document.site,
    theme: document.site.theme,
    ...(document.data && { data: document.data }),
  };
}

function PreviewBanner({ issues, input }: { issues: Issue[]; input: PageRenderInput }) {
  const text = messages[input.document.site.locale];
  return (
    <aside
      aria-label={text.previewIssues(issues.length)}
      className="border-b-4 border-accent bg-text px-5 py-3 text-sm text-background"
    >
      <details>
        <summary className="cursor-pointer font-semibold">
          {text.previewIssues(issues.length)}
        </summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {issues.slice(0, 20).map((issue) => (
            <li key={`${issue.locale ?? ""}:${issue.path.join(".")}:${issue.code}`}>
              <code>
                {issue.locale ? `${issue.locale} ` : ""}
                {issue.path.join(".")}
              </code>
              : {issue.message}
            </li>
          ))}
        </ul>
      </details>
    </aside>
  );
}

/** A complete HTML document for a page of a site. */
export function renderPage(input: PageRenderInput): string {
  const { document, page } = input;
  const context = createRenderContext(input);
  const issues = input.mode === "preview" ? (input.issues ?? []) : [];
  const body = insertCustomSections(
    renderToStaticMarkup(
      <RenderContext value={context}>
        <SitePage
          template={input.template}
          document={document}
          page={page}
          banner={issues.length > 0 ? <PreviewBanner issues={issues} input={input} /> : undefined}
          customSection={(section) => customSectionMarker(document, section)}
        />
      </RenderContext>,
    ),
    document,
    input.urls,
  );
  const theme = document.site.theme;
  const fonts = input.assets.fonts;
  const css = [themeToCss(theme), fontStackCss(theme), fontFaceCss(theme, fonts)].join("");
  const preview = input.mode === "preview";
  const studio = preview ? ` data-studio-origin="${escapeHtml(input.studioOrigin)}"` : "";
  const customCss = customSectionCss(document, page);
  const turnstile =
    input.mode === "published" && input.form?.turnstileSiteKey && pageHasForm(page)
      ? [`<script src="${turnstileOrigin}/turnstile/v0/api.js" async defer></script>`]
      : [];
  const text = messages[document.site.locale];
  const labels = [
    ["close", text.close],
    ["previous", text.previous],
    ["next", text.next],
  ]
    .map(([name, label]) => ` data-label-${name}="${escapeHtml(label ?? "")}"`)
    .join("");
  return [
    "<!doctype html>",
    `<html lang="${escapeHtml(document.site.locale)}"${labels}${studio}>`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    seoHead({
      document,
      page,
      urls: input.urls,
      noindex: input.noindex,
      languages: input.languages ?? [],
    }),
    ...fontPreloadLinks(theme, fonts),
    `<link rel="stylesheet" href="${escapeHtml(input.assets.stylesheet)}">`,
    `<style>${cssForStyle(css)}</style>`,
    ...(customCss ? [`<style>${cssForStyle(customCss)}</style>`] : []),
    `<script src="${escapeHtml(input.assets.script)}" defer></script>`,
    ...(preview ? [`<script src="${escapeHtml(input.assets.previewScript)}" defer></script>`] : []),
    ...(input.booking && pageHasBooking(page)
      ? [`<script src="${escapeHtml(input.assets.bookingScript)}" defer></script>`]
      : []),
    ...turnstile,
    "</head>",
    `<body class="min-h-screen bg-background text-text font-body antialiased">${body}</body>`,
    "</html>",
  ].join("\n");
}

/** A page of the site's own look telling that the address has no page. */
export function notFoundPage(document: SiteDocument, path: string): Page {
  const text = messages[document.site.locale].notFound;
  const home = document.pages.find((p) => p.path === "/");
  return {
    id: "not-found",
    path,
    title: text.title,
    noindex: true,
    sections: [
      {
        id: "not-found",
        type: "text",
        variant: "standard",
        props: {
          heading: text.heading,
          body: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [
                  { type: "text", text: text.text },
                  ...(home
                    ? [
                        {
                          type: "text" as const,
                          text: text.home,
                          marks: [
                            {
                              type: "link" as const,
                              attrs: { type: "page" as const, pageId: home.id },
                            },
                          ],
                        },
                      ]
                    : []),
                ],
              },
            ],
          },
        },
      },
    ],
  };
}
