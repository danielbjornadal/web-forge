/** A URL prefix pages may be loaded from: an origin and a path under it. */
export type AllowedPrefix = { origin: string; path: string };

/**
 * What one capture may reach on its origin: the session prefix (the allowed prefix plus the
 * first path segment after it, the draft token) and the shared static paths.
 */
export type Scope = { origin: string; session: string; shared: readonly string[] };

export type CaptureTarget = { url: URL; scope: Scope };

export type RequestKind = "document" | "resource";

/**
 * Encodings a server may decode after the check: `%25` (double encoding), `.`, `/` and `\`,
 * and the overlong UTF-8 forms that only ever spell ASCII.
 */
const ENCODED_TRICK = /%(?:25|2e|2f|5c|c0|c1|e0%[89]|f0%8)/i;

/** Parses one prefix such as `http://preview.localhost:3200/_preview/`. Throws on anything else. */
export function parseAllowedPrefix(value: string): AllowedPrefix {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(`"${value}" is not a URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new Error(`"${value}" must use http or https`);
  if (url.username || url.password) throw new Error(`"${value}" must not contain credentials`);
  if (url.search || url.hash) throw new Error(`"${value}" must not contain a query or fragment`);
  return { origin: url.origin, path: url.pathname };
}

/** Parses a comma-separated list of prefixes; at least one is required. */
export function parseAllowedPrefixes(list: string): AllowedPrefix[] {
  const prefixes = splitList(list).map(parseAllowedPrefix);
  if (prefixes.length === 0) throw new Error("at least one prefix is required");
  return prefixes;
}

/** Parses a comma-separated list of absolute, normalised path prefixes such as `/_forge/assets/`. */
export function parseSharedPaths(list: string): string[] {
  return splitList(list).map((path) => {
    if (!path.startsWith("/") || new URL(path, "http://x").pathname !== path)
      throw new Error(`"${path}" must be an absolute, normalised path`);
    if (ENCODED_TRICK.test(path)) throw new Error(`"${path}" must not contain encoded characters`);
    return path;
  });
}

function splitList(list: string): string[] {
  return list
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/** An http(s) URL without credentials, encoding tricks or fragment, else null. */
function parseHttpUrl(input: string): URL | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (ENCODED_TRICK.test(url.pathname)) return null;
  url.hash = "";
  return url;
}

function underPath(pathname: string, prefix: string): boolean {
  if (prefix.endsWith("/")) return pathname.startsWith(prefix);
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * The normalised page to load and its scope when `input` lies in a session under one of the
 * prefixes, otherwise null. Dot segments are resolved before the comparison.
 */
export function captureTarget(
  input: string,
  prefixes: readonly AllowedPrefix[],
  shared: readonly string[],
): CaptureTarget | null {
  const url = parseHttpUrl(input);
  if (!url) return null;
  for (const prefix of prefixes) {
    if (prefix.origin !== url.origin) continue;
    const base = prefix.path.endsWith("/") ? prefix.path : `${prefix.path}/`;
    if (!url.pathname.startsWith(base)) continue;
    const segment = url.pathname.slice(base.length).split("/")[0];
    if (!segment) continue;
    return { url, scope: { origin: url.origin, session: `${base}${segment}/`, shared } };
  }
  return null;
}

/** Documents stay in the session; other requests may also reach the shared paths. */
export function inScope(input: string, scope: Scope, kind: RequestKind): boolean {
  const url = parseHttpUrl(input);
  if (!url || url.origin !== scope.origin) return false;
  if (underPath(url.pathname, scope.session.slice(0, -1))) return true;
  return kind === "resource" && scope.shared.some((path) => underPath(url.pathname, path));
}
