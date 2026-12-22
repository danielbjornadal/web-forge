import type { Page, Section, SiteDocument } from "@forge/schema";
import { type SiteUrls, sitePath } from "./urls";

/**
 * Custom sections arrive as HTML the sandbox rendered and sanitized, in
 * `document.rendered` by section id. The page renders a marker for each, which is
 * replaced with that HTML once the page is a string.
 */

const markerAttribute = "data-forge-custom";
const markerPattern = new RegExp(
  `<template ${markerAttribute}="([A-Za-z0-9_-]{1,64})"></template>`,
  "g",
);

function renderedHtml(document: SiteDocument, sectionId: string): string | undefined {
  const rendered = document.rendered;
  return rendered && Object.hasOwn(rendered, sectionId) ? rendered[sectionId] : undefined;
}

/** The marker of a custom section with rendered HTML; null when it has none. */
export function customSectionMarker(document: SiteDocument, section: Section) {
  if (renderedHtml(document, section.id) === undefined) return null;
  return <template {...{ [markerAttribute]: section.id }} />;
}

/** The address of a root-relative URL under the base path: page links keep the link query. */
function rewriteUrl(value: string, urls: SiteUrls): string {
  if (!value.startsWith("/") || value.startsWith("//")) return value;
  if (value.startsWith("/_media/") || /[?#]/.test(value)) return `${urls.basePath}${value}`;
  return sitePath(urls, value);
}

function rewriteSrcset(value: string, urls: SiteUrls): string {
  return value
    .split(",")
    .map((candidate) => {
      const trimmed = candidate.trim();
      const [url = "", ...descriptors] = trimmed.split(/\s+/);
      return [rewriteUrl(url, urls), ...descriptors].join(" ");
    })
    .join(", ");
}

const tagPattern = /<[A-Za-z][^>]*>/g;
/** One whole attribute with its value, so text inside a value is never read as an attribute. */
const attributePattern = /(\s+)([^\s"=<>]+)="([^"]*)"/g;

/**
 * Puts root-relative `href`, `src` and `srcset` addresses of custom section HTML under
 * the base path, as page links and media addresses of built-in sections are in preview.
 * Only attributes inside tags change; the sanitizer escapes `>` and `"` in values.
 */
export function rewriteRootRelativeUrls(html: string, urls: SiteUrls): string {
  if (urls.basePath === "" && urls.linkQuery === "") return html;
  return html.replace(tagPattern, (tag) =>
    tag.replace(attributePattern, (attribute, space: string, name: string, value: string) => {
      if (name === "srcset") return `${space}srcset="${rewriteSrcset(value, urls)}"`;
      if (name === "href" || name === "src") return `${space}${name}="${rewriteUrl(value, urls)}"`;
      return attribute;
    }),
  );
}

/** Replaces the markers in a rendered page body with the custom sections' HTML. */
export function insertCustomSections(body: string, document: SiteDocument, urls: SiteUrls): string {
  return body.replace(markerPattern, (_marker, id: string) =>
    rewriteRootRelativeUrls(renderedHtml(document, id) ?? "", urls),
  );
}

/** The CSS of the custom section types the page uses, in the order of the document. */
export function customSectionCss(document: SiteDocument, page: Page): string {
  const types = new Set(page.sections.map((section) => section.type));
  return document.customSections
    .filter((def) => def.css && types.has(`custom:${def.slug}`))
    .map((def) => def.css)
    .join("\n");
}
