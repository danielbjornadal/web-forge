import type { Issue, SiteDocument } from "@forge/schema";
import { expect, it } from "vitest";
import { groupIssues } from "./issues";

const document = {
  pages: [
    { id: "home", path: "/", title: "Hjem", sections: [] },
    {
      id: "about",
      path: "/om-oss",
      title: "Om oss",
      sections: [
        { id: "s1", type: "hero", props: {} },
        { id: "s2", type: "text", props: {} },
        { id: "s3", type: "services", props: {} },
      ],
    },
  ],
  collections: [{ id: "c1", slug: "meny", name: "Meny", fields: {} }],
  items: [{ id: "i1", collectionId: "c1", data: {} }],
} as unknown as SiteDocument;

const issue = (path: Issue["path"]): Issue => ({ path, code: "invalid_props", message: "Wrong" });

it.each([
  {
    path: ["pages", 1, "sections", 2, "props", "items", 0, "title"],
    group: { scope: "page", pageId: "about", path: "/om-oss" },
    located: {
      location: "Page /om-oss › section 3 (services) › items[0].title",
      section: { index: 2, id: "s3", type: "services" },
      field: "items[0].title",
    },
  },
  {
    path: ["site", "header", "props", "navigation", 0, "pageId"],
    group: { scope: "site" },
    located: { location: "Site header › navigation[0].pageId" },
  },
  {
    path: ["items", 0, "data", "price"],
    group: { scope: "collection", collectionId: "c1", slug: "meny" },
    located: { location: "Collection meny › item i1 › price" },
  },
])("locates an issue at $path", ({ path, group, located }) => {
  expect(groupIssues(document, [issue(path)])).toEqual([
    expect.objectContaining({ ...group, issues: [expect.objectContaining(located)] }),
  ]);
});
