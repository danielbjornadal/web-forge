import type { Issue, SiteDocument } from "@forge/schema";
import { expect, it } from "vitest";
import type { DomainView } from "../services/domains";
import { type DomainNextAction, domainGuide, groupIssues } from "./views";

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

const domain = (values: Partial<DomainView>): DomainView => ({
  id: "d1",
  hostname: "www.bakeri.no",
  kind: "custom",
  status: "pending",
  isPrimary: false,
  records: [
    { type: "CNAME", name: "www.bakeri.no", value: "customers.sites.test", purpose: "routing" },
    {
      type: "TXT",
      name: "_forge-verify.www.bakeri.no",
      value: "forge-verify=token",
      purpose: "ownership",
    },
  ],
  ownershipVerified: false,
  createdAt: "2026-12-09T07:00:00Z",
  ...values,
});

it.each<[Partial<DomainView>, DomainNextAction, boolean]>([
  [{}, "create_dns_records", true],
  [{ ownershipVerified: true }, "wait_for_certificate", true],
  [{ status: "active", ownershipVerified: true }, "make_primary", true],
  [{ status: "active", isPrimary: true }, "none", true],
  [{ kind: "zone", status: "active", records: [] }, "make_primary", false],
  [{ status: "failed", failureReason: "moved" }, "fix_records", true],
  [
    { status: "failed", failureReason: "certificate_pending_validation_timed_out" },
    "fix_records",
    true,
  ],
  [{ status: "failed", failureReason: "timed_out" }, "fix_records", true],
  [{ status: "failed", failureReason: "ownership_not_verified" }, "add_again", false],
  [{ status: "failed", failureReason: "deleted" }, "add_again", false],
  [{ status: "failed", failureReason: "blocked" }, "contact_operator", false],
  [
    { kind: "zone", status: "failed", failureReason: "moved", records: [] },
    "contact_operator",
    false,
  ],
  [{ status: "failed", failureReason: "site_archived" }, "none", false],
])("guides a domain %o to %s, listing records: %s", (values, action, listsRecords) => {
  const guide = domainGuide(domain(values));
  expect(guide.next.action).toBe(action);
  expect(guide.records.length > 0).toBe(listsRecords);
});
