/** The only hosts a site may frame: map and video embeds. */
export const frameSources = [
  "https://www.google.com/maps/embed",
  "https://www.openstreetmap.org",
  "https://www.youtube-nocookie.com",
  "https://player.vimeo.com",
] as const;

/**
 * Headers of every HTML response. `frameAncestors` is `'none'` for published
 * pages and the Studio's origin for previews.
 */
export function htmlHeaders(options: {
  frameAncestors: string;
  referrerPolicy?: string;
}): Record<string, string> {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "media-src 'self'",
    `frame-src ${frameSources.join(" ")}`,
    "form-action 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    `frame-ancestors ${options.frameAncestors}`,
  ].join("; ");
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": csp,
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
