import { expect, it } from "vitest";
import type { DomainView } from "../services/domains";
import { type DomainNextAction, domainGuide } from "./domain-guide";

const domain = (values: Partial<DomainView>): DomainView => ({
  id: "d1",
  hostname: "www.bakeri.no",
  kind: "custom",
  status: "pending",
  isPrimary: false,
  records: [
    { type: "CNAME", name: "www.bakeri.no", value: "edge.webforge.test", purpose: "routing" },
    {
      type: "TXT",
      name: "_forge-verify.www.bakeri.no",
      value: "forge-verify=token",
      purpose: "ownership",
    },
  ],
  ownershipVerified: false,
  createdAt: "2026-12-09T07:00:00Z",
  siteLive: true,
  ...values,
});

it.each<[Partial<DomainView>, DomainNextAction, boolean]>([
  [{}, "create_dns_records", true],
  [{ status: "active", ownershipVerified: true }, "make_primary", true],
  [{ status: "active", isPrimary: true }, "none", true],
  [{ status: "active", isPrimary: true, siteLive: false }, "go_live", true],
  [{ kind: "external", status: "active", records: [] }, "make_primary", false],
  [{ status: "failed", failureReason: "ownership_not_verified" }, "add_again", false],
  [{ status: "failed", failureReason: "site_archived" }, "none", false],
  [
    { kind: "external", status: "failed", failureReason: "site_archived", records: [] },
    "none",
    false,
  ],
])("guides a domain %o to %s, listing records: %s", (values, action, listsRecords) => {
  const guide = domainGuide(domain(values));
  expect(guide.next.action).toBe(action);
  expect(guide.records.length > 0).toBe(listsRecords);
});
