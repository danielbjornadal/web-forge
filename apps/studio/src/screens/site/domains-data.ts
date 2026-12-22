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
  | "hostname_taken"
  | "domain_limit"
  | "site_not_claimed"
  | "unknown";

const hostnameReasons = new Set<AddDomainError>([
  "malformed",
  "ip_address",
  "single_label",
  "wildcard",
  "reserved",
]);
const conflictReasons = new Set<AddDomainError>(["hostname_taken", "domain_limit"]);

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
      return reason === "site_not_claimed" ? reason : "unknown";
    default:
      return "unknown";
  }
}

/** The key of a failed domain's reason in plain words. */
export function failureKey(
  reason: string | undefined,
): "ownership_not_verified" | "hostname_taken" | "site_archived" | "unknown" {
  return reason === "ownership_not_verified" ||
    reason === "hostname_taken" ||
    reason === "site_archived"
    ? reason
    : "unknown";
}
