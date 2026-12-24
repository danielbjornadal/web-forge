import { expect, it } from "vitest";
import { searchFunctions } from "./search";

/** The functions an answer shows with a line each. */
const shown = (query: string) =>
  [...searchFunctions(query).matchAll(/^(\w+) \((?:read|write|confirm)\): /gm)].map(
    ([, name]) => name,
  );

it.each([
  { query: "delete a customer", first: ["deleteCustomer"] },
  { query: "spam in the contact form", first: ["listMessages", "updateMessage"] },
  { query: "English translations", first: ["getTranslations", "updateTranslations"] },
  { query: "undo the last publish", first: ["rollbackSite"] },
  { query: "holiday", first: ["addTimeOff"] },
  { query: "getCustomers", first: ["getCustomer"] },
])("finds what to call for: $query", ({ query, first }) => {
  expect(shown(query).slice(0, first.length).toSorted()).toEqual(first);
});

it("shows how to call the functions a query names, and what is close to a name nobody has", () => {
  const answer = searchFunctions("deletePage, listCustomer");
  expect(answer).toContain("deletePage({ siteId, pageId }): null");
  expect(answer).toContain("no function listCustomer");
  expect(shown("deletePage, listCustomer")).toContain("listCustomers");
});
