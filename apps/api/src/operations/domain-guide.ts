import type { DomainRecord, DomainView } from "../services/domains";

/** What an agent does next about a domain; `steps` say how, in order. */
export type DomainNextAction =
  | "create_dns_records"
  | "add_again"
  | "make_primary"
  | "go_live"
  | "none";

const recordNotes: Record<DomainRecord["purpose"], string> = {
  routing: "Sends visitors to the site",
  ownership: "Proves the domain is the site's; it may be removed once the domain is active",
};

const failureWords: Record<string, string> = {
  ownership_not_verified: "The ownership record was not found within 72 hours.",
  hostname_taken:
    "Another site proved that it owns the hostname, so this site cannot use it. Check the hostname with the owner, and remove the domain here.",
  site_archived:
    "The domain was disconnected when the site was archived. Once the site is restored, remove the domain and add it again.",
};

function nextSteps(domain: DomainView): { action: DomainNextAction; steps: string[] } {
  if (domain.status === "failed") {
    const why = failureWords[domain.failureReason ?? ""] ?? "The domain does not work.";
    if (domain.kind !== "custom" || domain.failureReason !== "ownership_not_verified")
      return { action: "none", steps: [why] };
    return {
      action: "add_again",
      steps: [
        why,
        "Remove the domain with removeDomain and add it again with addDomain. The new domain gets a new ownership value; when another site has proven the hostname meanwhile, it cannot be added here.",
        "Create the records of the new answer within 72 hours.",
      ],
    };
  }

  if (domain.status === "pending")
    return {
      action: "create_dns_records",
      steps: [
        `Create every record of records where the DNS of ${domain.hostname} is managed: with your own DNS tool for that provider (such as its MCP server), or by giving the owner the type, name and value of each. Web Forge never writes DNS itself. Write names and values exactly as shown; a provider that adds the domain to the name itself takes the name without it, such as _forge-verify for the TXT record.`,
        "Then call checkDomain, which looks the ownership record up at once; Web Forge also checks pending domains every minute by itself. DNS changes take from a few minutes to some hours.",
        "When the ownership record has not been found within 72 hours of adding the domain, the domain fails and has to be added again.",
      ],
    };

  const served = [`The site answers on ${domain.hostname} once its DNS leads to Web Forge.`];
  if (!domain.siteLive)
    served.push(
      "The site is private: search engines are told to stay away on this domain too, and it sends no e-mail and takes no bookings. Make it live with makeSiteLive when the business is to use it.",
    );
  if (domain.kind === "custom")
    served.push("Keep the routing record; the ownership record may now be removed.");
  if (domain.kind === "external")
    served.push("Web Forge only stores this domain; its DNS is set up outside Web Forge.");
  if (domain.isPrimary)
    return {
      action: domain.siteLive ? "none" : "go_live",
      steps: [
        ...served,
        "It is the primary domain: the site's other addresses send visitors to it.",
      ],
    };
  return {
    action: "make_primary",
    steps: [
      ...served,
      "Make it the primary domain with setPrimaryDomain, unless another domain of the site should be: the site's other addresses then send visitors to it.",
    ],
  };
}

/**
 * A domain with each record's purpose and the next step, for an agent to carry on without the
 * Studio. A failed domain lists no records, since its values are not the ones to create.
 */
export function domainGuide(domain: DomainView) {
  return {
    ...domain,
    records:
      domain.status === "failed"
        ? []
        : domain.records.map((record) => ({ ...record, note: recordNotes[record.purpose] })),
    next: nextSteps(domain),
  };
}
