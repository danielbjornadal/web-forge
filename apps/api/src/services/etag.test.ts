import { expect, it } from "vitest";
import { ifNoneMatchMatches } from "./etag";

const etag = '"3f2b6c1e"';

it.each([
  { header: undefined, matches: false },
  { header: '"3f2b6c1e"', matches: true },
  { header: 'W/"3f2b6c1e"', matches: true },
  { header: '"other", "3f2b6c1e"', matches: true },
  { header: '"other",W/"3f2b6c1e" ', matches: true },
  { header: '"a,b", "3f2b6c1e"', matches: true },
  { header: "*", matches: true },
  { header: ' "other" , "another"', matches: false },
  { header: "3f2b6c1e", matches: false },
  { header: '"3f2b6c1e', matches: false },
  { header: '"other" "3f2b6c1e"', matches: false },
  { header: "", matches: false },
])("If-None-Match $header matches: $matches", ({ header, matches }) => {
  expect(ifNoneMatchMatches(header, etag)).toBe(matches);
});
