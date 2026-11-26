/** The only hosts a site may frame: map and video embeds. */
export const frameSources = [
  "https://www.google.com/maps/embed",
  "https://www.openstreetmap.org",
  "https://www.youtube-nocookie.com",
  "https://player.vimeo.com",
] as const;

/** Where Cloudflare Turnstile loads its script and challenge frame from. */
export const turnstileOrigin = "https://challenges.cloudflare.com";

type CspOptions = { frameAncestors: string; turnstile?: boolean };

/**
 * The Content-Security-Policy of HTML responses. `frameAncestors` is `'none'` for
 * published pages and the Studio's origin for previews. `turnstile` allows Cloudflare
 * Turnstile, for published pages with a contact form when it is configured.
 */
export function contentSecurityPolicy(options: CspOptions): string {
  const turnstile = options.turnstile ? ` ${turnstileOrigin}` : "";
  return [
    "default-src 'self'",
    `script-src 'self'${turnstile}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "media-src 'self'",
    `frame-src ${frameSources.join(" ")}${turnstile}`,
    "form-action 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    `frame-ancestors ${options.frameAncestors}`,
  ].join("; ");
}

/** Headers of every HTML response. */
export function htmlHeaders(
  options: CspOptions & { referrerPolicy?: string },
): Record<string, string> {
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": contentSecurityPolicy(options),
    "Referrer-Policy": options.referrerPolicy ?? "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
    "Permissions-Policy":
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
  };
}

/** Headers of a file that must never run as a page: an SVG or anything that is not an image. */
export const sandboxedFileHeaders = {
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
} as const;
