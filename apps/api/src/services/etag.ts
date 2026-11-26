/**
 * Whether an `If-None-Match` header matches `etag` (RFC 9110, section 13.1.2): `*`, or a
 * comma-separated list of entity tags compared weakly, so `W/"a"` matches `"a"`.
 * A malformed header matches nothing.
 */
export function ifNoneMatchMatches(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false;
  const opaque = (tag: string) => (tag.startsWith("W/") ? tag.slice(2) : tag);
  const wanted = opaque(etag);
  let i = 0;
  const skip = () => {
    while (i < header.length && (header[i] === " " || header[i] === "\t")) i++;
  };
  for (;;) {
    skip();
    if (i >= header.length) return false;
    if (header[i] === "*") {
      i++;
      skip();
      return i >= header.length;
    }
    const start = i;
    if (header.startsWith("W/", i)) i += 2;
    if (header[i] !== '"') return false;
    const end = header.indexOf('"', i + 1);
    if (end < 0) return false;
    if (opaque(header.slice(start, end + 1)) === wanted) return true;
    i = end + 1;
    skip();
    if (i >= header.length) return false;
    if (header[i] !== ",") return false;
    i++;
  }
}
