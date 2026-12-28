import { z } from "zod";
import {
  addDomain,
  addDomainInputSchema,
  type DomainView,
  listDomains,
  refreshDomain,
  removeDomain,
  setPrimaryDomain,
  unsetPrimaryDomain,
} from "../services/domains";
import { domainGuide } from "./domain-guide";
import { domainId, siteId } from "./inputs";
import { operation, removal } from "./operation";

const domains = "/sites/:siteId/domains" as const;

const guided = ({ domain }: { domain: DomainView }) => ({ domain: domainGuide(domain) });

const domain: ReturnType<typeof domainGuide> = {
  id: "2f6a0f0e-98a7-4c3e-8b1d-7a5b3c2d1e0f",
  hostname: "www.frisorbryggen.no",
  kind: "custom",
  status: "pending",
  isPrimary: false,
  records: [
    {
      type: "CNAME",
      name: "www.frisorbryggen.no",
      value: "sites.example.com",
      purpose: "routing",
      note: "Sends visitors to the site",
    },
  ],
  ownershipVerified: false,
  createdAt: "2030-01-05T09:00:00.000Z",
  siteLive: false,
  next: { action: "create_dns_records", steps: ["Create every record of records …"] },
};

/** The site's own hostnames. */
export const domainOperations = [
  operation({
    name: "listDomains",
    route: `GET ${domains}`,
    agents: "read",
    description:
      "The site's own domains. status is pending, active or failed (with failureReason), kind custom (DNS managed elsewhere, active once its ownership record is found) or external (under the sites domain). records are the DNS records to create, and next.steps what to do about the domain now. Needs sites:read.",
    input: z.strictObject({ siteId }),
    run: ({ deps, principal }, input) => listDomains(deps, principal, input.siteId),
    answer: (listed) => ({
      domains: listed.domains.filter(({ kind }) => kind !== "preview").map(domainGuide),
    }),
    example: { domains: [domain] },
  }),
  operation({
    name: "addDomain",
    route: `POST ${domains}`,
    agents: "write",
    module: null,
    status: 201,
    description:
      "Puts the site on a hostname of the business's own, before or after it is claimed. Answers the DNS records to create; Web Forge never writes DNS itself. Create them with your own DNS tool or give them to the owner exactly as written, then call checkDomain. Prefer the www. address: a CNAME at a bare domain needs CNAME flattening or ALIAS records. Needs workspace:admin.",
    input: z.strictObject({
      siteId,
      hostname: addDomainInputSchema.shape.hostname.describe("alone, such as www.bakeri.no"),
    }),
    run: async ({ deps, principal }, { siteId: id, ...input }) => ({
      domain: await addDomain(deps, principal, id, input),
    }),
    answer: guided,
    example: { domain },
  }),
  operation({
    name: "checkDomain",
    route: `POST ${domains}/:domainId/refresh`,
    agents: "write",
    module: null,
    description:
      "Looks a pending domain's ownership record up in DNS now; it becomes active once found. Web Forge also checks every minute by itself, so call it after creating records, not in a loop. Needs workspace:admin.",
    input: z.strictObject({ siteId, domainId }),
    run: async ({ deps, principal }, input) => ({
      domain: await refreshDomain(deps, principal, input.siteId, input.domainId),
    }),
    answer: guided,
    example: { domain },
  }),
  operation({
    name: "setPrimaryDomain",
    route: `POST ${domains}/:domainId/primary`,
    agents: "confirm",
    module: null,
    description:
      "Makes an active domain the primary one: the site's other addresses send visitors to it, and the former primary stops being it. Needs workspace:admin.",
    input: z.strictObject({ siteId, domainId }),
    run: async ({ deps, principal }, input) => ({
      domain: await setPrimaryDomain(deps, principal, input.siteId, input.domainId),
    }),
    answer: guided,
    example: { domain },
  }),
  operation({
    name: "unsetPrimaryDomain",
    route: `DELETE ${domains}/:domainId/primary`,
    agents: "confirm",
    module: null,
    description:
      "Makes a domain stop being primary, so the site has none and each address serves it. Needs workspace:admin.",
    input: z.strictObject({ siteId, domainId }),
    run: async ({ deps, principal }, input) => ({
      domain: await unsetPrimaryDomain(deps, principal, input.siteId, input.domainId),
    }),
    answer: guided,
    example: { domain },
  }),
  removal({
    name: "removeDomain",
    route: `DELETE ${domains}/:domainId`,
    description:
      "Removes a domain: the site stops answering on it at once. Its DNS records are for whoever manages the DNS to remove. Needs workspace:admin.",
    input: z.strictObject({ siteId, domainId }),
    run: ({ deps, principal }, input) =>
      removeDomain(deps, principal, input.siteId, input.domainId),
  }),
];
