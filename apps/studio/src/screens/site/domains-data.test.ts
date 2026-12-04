import { expect, it } from "vitest";
import { ApiError } from "../../api/client";
import { addDomainError } from "./domains-data";

const refusal = (status: number, code: string, reason?: string) =>
  new ApiError(status, code, "refused", reason === undefined ? undefined : { reason });

it.each([
  [refusal(422, "invalid_hostname", "ip_address"), "ip_address"],
  [refusal(422, "invalid_hostname", "reserved"), "reserved"],
  [refusal(422, "invalid_hostname", "not_covered_by_certificate"), "not_covered_by_certificate"],
  [refusal(422, "invalid_hostname", "something_new"), "malformed"],
  [refusal(400, "validation_failed"), "malformed"],
  [refusal(409, "conflict", "hostname_taken"), "hostname_taken"],
  [refusal(409, "conflict", "hostname_on_zone"), "hostname_on_zone"],
  [refusal(409, "conflict", "domain_limit"), "domain_limit"],
  [refusal(409, "conflict", "dns_record_exists"), "dns_record_exists"],
  [refusal(403, "forbidden", "site_not_claimed"), "site_not_claimed"],
  [refusal(403, "forbidden", "managed_zone_admin_only"), "managed_zone_admin_only"],
  [refusal(403, "forbidden", "role"), "unknown"],
  [refusal(503, "domains_not_configured"), "not_configured"],
  [refusal(502, "cloudflare_failed", "timeout"), "cloudflare_failed"],
  [new Error("offline"), "unknown"],
])("adding a domain refused with %o shows %s", (error, expected) => {
  expect(addDomainError(error)).toBe(expected);
});
