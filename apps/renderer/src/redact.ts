/**
 * A request path fit for logs: the signed token of a preview path is replaced,
 * since anyone holding it can read the draft. `/_preview/<token>/om-oss` becomes
 * `/_preview/[redacted]/om-oss`.
 */
export function redactPath(path: string): string {
  return path.replace(/^\/_preview\/[^/?#]+/, "/_preview/[redacted]");
}
