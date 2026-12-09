import type { McpServer } from "@modelcontextprotocol/server";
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
} from "../../services/domains";
import { siteId } from "../inputs";
import { annotations, defineTool, type ToolContext } from "../tool";
import { domainGuide, domainSummary } from "../views";

const domainId = z.string().describe("The domain's id; forge_list_domains lists them.");

const domainOutput = z.looseObject({
  domain: z.looseObject({
    id: z.string(),
    hostname: z.string(),
    status: z.string(),
    next: z.looseObject({ action: z.string(), steps: z.array(z.string()) }),
  }),
});

const answer = (domain: DomainView) => ({
  summary: domainSummary(domain),
  data: { domain: domainGuide(domain) },
});

const managing =
  "Needs the workspace:admin scope; an API key adds and changes `custom` domains of claimed sites only.";

export function registerDomainTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal } = ctx;

  defineTool(
    server,
    ctx,
    "forge_list_domains",
    {
      title: "List a site's domains",
      description:
        "The site's own domains, each as the Studio's domain card shows it: kind, status (pending, active, failed), when it was last checked, which one is primary, the DNS records to create with each one's purpose and whether it is required, and next: { action, steps }, what to do about the domain now. A `custom` domain is the owner's hostname at their own DNS provider; a `zone` domain lies in Web Forge's own Cloudflare zones, whose DNS Web Forge manages, so it has no records to create; an `external` domain is the sites domain or a name under it, which Web Forge only stores while its DNS is set up outside Web Forge. configured: false means this installation cannot add custom domains.",
      input: z.strictObject({ siteId }),
      output: z.looseObject({ domains: z.array(z.looseObject({ hostname: z.string() })) }),
      annotations: annotations.read,
    },
    async ({ siteId: id }) => {
      const { domains, configured } = await listDomains(deps, principal, id);
      const own = domains.filter((d) => d.kind !== "preview");
      const primary = own.find((d) => d.isPrimary);
      const head = `${own.length} domains${primary ? `, primary ${primary.hostname}` : ""}${configured ? "" : "; custom domains are not set up on this server"}.`;
      return {
        summary: [head, ...own.map(domainSummary)].join("\n\n"),
        data: { domains: own.map(domainGuide), configured },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_add_domain",
    {
      title: "Add a domain",
      description: `Puts the site on a hostname of the business's own, such as www.bakeri.no, once the owner has claimed the site. The answer is the pending domain with the DNS records to create where the hostname's DNS is managed (a CNAME that sends visitors to the site and a TXT record that proves ownership) and next.steps; follow them, then call forge_check_domain. Prefer the www. address: a CNAME record at a bare domain (bakeri.no) works only with DNS providers that offer CNAME flattening or ALIAS records, and the owner can forward the bare domain to the www. address there. ${managing}`,
      input: z.strictObject({
        siteId,
        hostname: addDomainInputSchema.shape.hostname.describe(
          "The hostname alone, such as www.bakeri.no: no https://, path or port.",
        ),
      }),
      output: domainOutput,
      annotations: annotations.create,
    },
    async ({ siteId: id, hostname }) => answer(await addDomain(deps, principal, id, { hostname })),
  );

  defineTool(
    server,
    ctx,
    "forge_check_domain",
    {
      title: "Check a domain now",
      description: `Checks the domain at Cloudflare and its ownership record in DNS at once, as the Studio's Check now does: a pending domain is validated again, and so is a failed one Cloudflare still holds, with a new 14-day window. A domain whose next.action is add_again does not come back this way. Answers the domain with its status and next.steps. Web Forge also checks pending domains by itself, so call it after creating or fixing records, not in a loop. ${managing}`,
      input: z.strictObject({ siteId, domainId }),
      output: domainOutput,
      annotations: annotations.update,
    },
    async ({ siteId: id, domainId: domain }) =>
      answer(await refreshDomain(deps, principal, id, domain)),
  );

  defineTool(
    server,
    ctx,
    "forge_set_primary_domain",
    {
      title: "Make a domain primary",
      description: `With primary true (the default), makes an active domain the site's primary one: the site's other addresses, its address under the sites domain included, send visitors to it, and the former primary stops being it. With primary false, the domain stops being primary and the site has none. ${managing}`,
      input: z.strictObject({
        siteId,
        domainId,
        primary: z
          .boolean()
          .default(true)
          .describe("true makes the domain primary; false makes it stop being primary."),
      }),
      output: domainOutput,
      annotations: annotations.update,
    },
    async ({ siteId: id, domainId: domain, primary }) =>
      answer(await (primary ? setPrimaryDomain : unsetPrimaryDomain)(deps, principal, id, domain)),
  );

  defineTool(
    server,
    ctx,
    "forge_remove_domain",
    {
      title: "Remove a domain",
      description: `Removes the domain: the site stops answering on its hostname at once. A domain of Web Forge's own zones only a platform admin removes. ${managing}`,
      input: z.strictObject({ siteId, domainId }),
      output: z.looseObject({ removed: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: id, domainId: domain }) => {
      await removeDomain(deps, principal, id, domain);
      return {
        summary:
          "Removed the domain; the site no longer answers on its hostname. For a custom domain, remove its records (the CNAME and the _forge-verify TXT record) where the hostname's DNS is managed, or tell the owner to.",
        data: { removed: domain },
      };
    },
  );
}
