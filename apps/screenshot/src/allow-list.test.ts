import { expect, it } from "vitest";
import { captureTarget, inScope, parseAllowedPrefixes, type Scope } from "./allow-list";

const prefixes = parseAllowedPrefixes(
  "http://preview.localhost:3200/_preview/, http://localhost:4000/docs",
);
const shared = ["/_forge/assets/"];
const P = "http://preview.localhost:3200/_preview";

it.each([
  {
    name: "a page in a session, without its fragment",
    url: `${P}/abc/about?x=1#team`,
    expected: { href: `${P}/abc/about?x=1`, session: "/_preview/abc/" },
  },
  {
    name: "the session root without a trailing slash",
    url: `${P}/abc`,
    expected: { href: `${P}/abc`, session: "/_preview/abc/" },
  },
  {
    name: "dot segments that stay under the prefix",
    url: "http://PREVIEW.localhost:3200/_preview/a/../b/",
    expected: { href: `${P}/b/`, session: "/_preview/b/" },
  },
  {
    name: "a page below a prefix without a trailing slash",
    url: "http://localhost:4000/docs/a/b",
    expected: { href: "http://localhost:4000/docs/a/b", session: "/docs/a/" },
  },
  { name: "the prefix itself, without a session", url: `${P}/`, expected: null },
  { name: "another host", url: "http://evil.localhost:3200/_preview/abc/", expected: null },
  { name: "another port", url: "http://preview.localhost:3201/_preview/abc/", expected: null },
  { name: "another scheme", url: "https://preview.localhost:3200/_preview/abc/", expected: null },
  { name: "a path outside the prefix", url: "http://preview.localhost:3200/admin", expected: null },
  {
    name: "a path sharing the prefix's letters",
    url: "http://localhost:4000/docsx/a",
    expected: null,
  },
  { name: "dot segments leading outside", url: `${P}/../admin`, expected: null },
  { name: "encoded dot segments leading outside", url: `${P}/%2e%2e/admin`, expected: null },
  { name: "an encoded dot the parser keeps", url: `${P}/abc/%2e%2e%2fx`, expected: null },
  { name: "an encoded slash", url: `${P}/abc%2F..%2F..%2Fadmin`, expected: null },
  { name: "an encoded backslash", url: `${P}/abc/..%5Cadmin`, expected: null },
  { name: "double encoding", url: `${P}/abc/%252e%252e/admin`, expected: null },
  { name: "an overlong dot", url: `${P}/abc/%c0%ae%c0%ae/admin`, expected: null },
  { name: "an overlong slash", url: `${P}/abc/..%e0%80%afadmin`, expected: null },
  {
    name: "credentials",
    url: "http://user:secret@preview.localhost:3200/_preview/abc/",
    expected: null,
  },
  { name: "a file URL", url: "file:///_preview/abc", expected: null },
  { name: "text that is no URL", url: "/_preview/abc", expected: null },
])("captureTarget: $name", ({ url, expected }) => {
  const target = captureTarget(url, prefixes, shared);
  expect(target && { href: target.url.href, session: target.scope.session }).toEqual(expected);
});

const scope: Scope = {
  origin: "http://preview.localhost:3200",
  session: "/_preview/abc/",
  shared,
};

it.each([
  { name: "a page of the session", url: `${P}/abc/about`, kind: "document", expected: true },
  {
    name: "an image of the session",
    url: `${P}/abc/media/a.png`,
    kind: "resource",
    expected: true,
  },
  {
    name: "a shared asset",
    url: "http://preview.localhost:3200/_forge/assets/a.css",
    kind: "resource",
    expected: true,
  },
  {
    name: "a shared asset as a document",
    url: "http://preview.localhost:3200/_forge/assets/a.html",
    kind: "document",
    expected: false,
  },
  { name: "another session's page", url: `${P}/abd/`, kind: "document", expected: false },
  {
    name: "another session's resource",
    url: `${P}/abcd/secret.json`,
    kind: "resource",
    expected: false,
  },
  {
    name: "another path on the origin",
    url: "http://preview.localhost:3200/api/sites",
    kind: "resource",
    expected: false,
  },
  {
    name: "another origin",
    url: "http://cdn.localhost:3200/_forge/assets/a.css",
    kind: "resource",
    expected: false,
  },
  {
    name: "an encoded escape from the session",
    url: `${P}/abc/%2e%2e/abd/`,
    kind: "resource",
    expected: false,
  },
  { name: "a data URL", url: "data:text/html,hi", kind: "document", expected: false },
] as const)("inScope: $name", ({ url, kind, expected }) => {
  expect(inScope(url, scope, kind)).toBe(expected);
});
