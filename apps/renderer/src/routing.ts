import type { Page, SiteDocument } from "@forge/schema";

export type Route =
  | { kind: "page"; page: Page }
  | { kind: "redirect"; status: 301 | 302; location: string }
  | { kind: "not-found" };

function decode(path: string): string {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

/**
 * What a request path of a site leads to. Paths are case-sensitive. In order:
 * the page with the path; a redirect of the site whose `from` is the path; the
 * path without trailing slashes, when that is a page or a redirect (301); not found.
 *
 * `address(path)` turns a path of the site into the address to send the visitor to.
 */
export function routePath(
  document: SiteDocument,
  requestPath: string,
  address: (path: string) => string,
): Route {
  const pages = new Map(document.pages.map((page) => [page.path, page]));
  const redirects = document.site.redirects ?? [];

  const redirectFor = (path: string): Route | undefined => {
    const decoded = decode(path);
    const redirect = redirects.find((r) => r.from === path || r.from === decoded);
    if (!redirect) return undefined;
    const location = redirect.to.startsWith("/") ? address(redirect.to) : redirect.to;
    return { kind: "redirect", status: redirect.permanent === false ? 302 : 301, location };
  };

  const page = pages.get(requestPath);
  if (page) return { kind: "page", page };
  const redirect = redirectFor(requestPath);
  if (redirect) return redirect;

  let end = requestPath.length;
  while (end > 0 && requestPath.charCodeAt(end - 1) === 0x2f) end--;
  const trimmed = requestPath.slice(0, end) || "/";
  if (trimmed !== requestPath) {
    if (pages.has(trimmed)) return { kind: "redirect", status: 301, location: address(trimmed) };
    const trimmedRedirect = redirectFor(trimmed);
    if (trimmedRedirect) return trimmedRedirect;
  }
  return { kind: "not-found" };
}
