import { useQuery } from "@tanstack/react-query";
import { isApiError } from "../../api/client";
import { api } from "../../api/endpoints";

export function useDomains(siteId: string) {
  return useQuery({
    queryKey: ["domains", siteId],
    queryFn: () => api.listDomains(siteId),
  });
}

/** Why adding a domain was refused, as the key of its message under the hostname field. */
export type AddDomainError =
  | "malformed"
  | "ip_address"
  | "single_label"
  | "wildcard"
  | "reserved"
  | "refused_by_cloudflare"
  | "hostname_taken"
  | "hostname_on_zone"
  | "domain_limit"
  | "site_not_claimed"
  | "not_configured"
  | "cloudflare_failed"
  | "dns_record_exists"
  | "managed_zone_admin_only"
  | "not_covered_by_certificate"
  | "unknown";

const hostnameReasons = new Set<AddDomainError>([
  "malformed",
  "ip_address",
  "single_label",
  "wildcard",
  "reserved",
  "refused_by_cloudflare",
  "not_covered_by_certificate",
]);
const conflictReasons = new Set<AddDomainError>([
  "hostname_taken",
  "hostname_on_zone",
  "domain_limit",
  "dns_record_exists",
]);
const forbiddenReasons = new Set<AddDomainError>(["site_not_claimed", "managed_zone_admin_only"]);

/** The refusal an API error of `POST /domains` stands for. */
export function addDomainError(error: unknown): AddDomainError {
  if (!isApiError(error)) return "unknown";
  const reason = (error.details as { reason?: unknown } | undefined)?.reason as AddDomainError;
  switch (error.code) {
    case "validation_failed":
      return "malformed";
    case "invalid_hostname":
      return hostnameReasons.has(reason) ? reason : "malformed";
    case "conflict":
      return conflictReasons.has(reason) ? reason : "hostname_taken";
    case "forbidden":
      return forbiddenReasons.has(reason) ? reason : "unknown";
    case "domains_not_configured":
      return "not_configured";
    case "cloudflare_failed":
      return "cloudflare_failed";
    default:
      return "unknown";
  }
}

/** The key of a failed domain's reason in plain words; every certificate failure is one. */
export function failureKey(
  reason: string | undefined,
):
  | "moved"
  | "blocked"
  | "deleted"
  | "certificate"
  | "ownership_not_verified"
  | "timed_out"
  | "site_archived"
  | "unknown" {
  if (!reason) return "unknown";
  if (reason.startsWith("certificate_")) return "certificate";
  switch (reason) {
    case "moved":
    case "blocked":
    case "deleted":
    case "ownership_not_verified":
    case "timed_out":
    case "site_archived":
      return reason;
    default:
      return "unknown";
  }
}
