import { expect, it } from "vitest";
import { loggedPath } from "./request-context";

it.each([
  ["/claim/abcdef234567", "/claim/<token>"],
  ["/invite/abcdef234567", "/invite/<token>"],
  ["/v1/claims/abcdef234567/redeem", "/v1/claims/<token>/redeem"],
  ["/v1/invites/abcdef234567", "/v1/invites/<token>"],
  ["/v1/invites/accept", "/v1/invites/accept"],
  ["/v1/screenshots/1765270000-abcdef/page.webp", "/v1/screenshots/<id>/page.webp"],
  ["/v1/sites/0b0e5c1e/claim-links", "/v1/sites/0b0e5c1e/claim-links"],
])("logs %s as %s", (path, logged) => {
  expect(loggedPath(path)).toBe(logged);
});
