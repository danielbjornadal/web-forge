import {
  businessDetailsSchema,
  imageValueSchema,
  redirectSchema,
  sectionIdSchema,
  siteLocales,
  siteSettingsSchema,
  themeTokensSchema,
} from "@forge/schema";
import { templates } from "@forge/sections";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { listDomains } from "../../services/domains";
import { listPages } from "../../services/pages";
import { listSnapshots } from "../../services/publish";
import {
  archiveSite,
  createSite,
  createSiteInputSchema,
  getSite,
  listSites,
  type SiteView,
  updateSiteSettings,
} from "../../services/sites";
import { sectionProps, siteId } from "../inputs";
import { annotations, defineTool, type ToolContext } from "../tool";
import { pageOutline, siteAddress, siteSummary } from "../views";

const siteSection = (type: "header" | "footer", description: string) =>
  z
    .strictObject({
      id: sectionIdSchema.optional(),
      type: z.literal(type).default(type),
      variant: z.string().max(40).optional().describe("A variant from forge_get_section_type."),
      props: sectionProps,
    })
    .describe(description);

const settingFields = {
  business: businessDetailsSchema.describe(
    "Business details: name, address, phone, e-mail, opening hours (weekly intervals and dated exceptions) and social links. Contact, map, opening-hours and footer sections fall back to them.",
  ),
  favicon: imageValueSchema.describe(
    "A square PNG or SVG; 180 pixels or more makes a sharp home-screen icon (apple-touch-icon). An .ico file is not accepted.",
  ),
  seo: siteSettingsSchema.shape.seo
    .unwrap()
    .describe(
      "titleTemplate such as '%s | Business name', the site's description and social image.",
    ),
  redirects: z
    .array(redirectSchema)
    .max(1000)
    .describe(
      "From each path of the old site to its new page: { from: '/about.html', to: '/om-oss' }.",
    ),
  files: siteSettingsSchema.shape.files
    .unwrap()
    .describe(
      "Media served as they are at addresses of the site, for files other services read there: [{ path: '/.well-known/security.txt', mediaId }]. A path ends in a file name with an extension; upload the file first (JSON, TXT and CSV are stored byte for byte).",
    ),
  header: siteSection(
    "header",
    "The header on every page: logo, navigation links to the pages, one call-to-action button.",
  ),
  footer: siteSection("footer", "The footer on every page: link columns, a closing note."),
  languages: siteSettingsSchema.shape.languages
    .unwrap()
    .describe(
      "Further languages besides locale, each served under its prefix (/en, /en/…): [{ locale: 'en-GB', live: false }]. Translate with forge_get_translations and forge_set_translations; live: true shows the language on the published site after the next publish. Removing a language keeps its translations.",
    ),
};

const theme = themeTokensSchema.describe(
  "Colours (hex), heading and body fonts, corner radius and spacing. Take the colours from the business's brand and keep text readable (WCAG AA contrast).",
);

const homePage = createSiteInputSchema.shape.home.unwrap();

const siteOutput = z.looseObject({
  site: z.looseObject({ id: z.string(), name: z.string(), draftRevision: z.number() }),
});

export function registerSiteTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal, options } = ctx;
  const located = (site: SiteView) => ({
    ...siteSummary(site),
    ...siteAddress(site, options.sitesBaseUrl),
  });

  defineTool(
    server,
    ctx,
    "forge_list_sites",
    {
      title: "List sites",
      description:
        "The sites this API key can reach, newest first, with their draft revision and whether they are published.",
      input: z.strictObject({}),
      output: z.looseObject({ sites: z.array(z.looseObject({ id: z.string() })) }),
      annotations: annotations.read,
    },
    async () => {
      const sites = await listSites(deps, principal);
      return { summary: `${sites.length} sites`, data: { sites: sites.map(siteSummary) } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_create_site",
    {
      title: "Create a site",
      description:
        "Creates a site with an empty home page at /. Give the locale, a theme from the business's brand and the home page's title and description in homePage; business details, SEO, redirects, header and footer can go in settings now or later with forge_update_site_settings. Returns the site and the home page's id and revision.",
      input: z.strictObject({
        name: createSiteInputSchema.shape.name.describe("The business's name as it should appear."),
        slug: createSiteInputSchema.shape.slug.describe(
          "Short name for addresses; made from the name when absent.",
        ),
        templateId: createSiteInputSchema.shape.templateId.describe(
          `A template from forge_list_templates: ${Object.keys(templates).join(", ")}.`,
        ),
        locale: createSiteInputSchema.shape.locale.describe(
          `The site's language, the one its content is written in: ${siteLocales.join(", ")}. nb-NO is bokmål, nn-NO nynorsk.`,
        ),
        theme: theme.optional(),
        settings: z.strictObject(settingFields).partial().optional(),
        homePage: z
          .strictObject({
            title: homePage.shape.title.describe(
              "The home page's title, shown in the browser tab and search results (about 60 characters at most), such as the business's name and what it does.",
            ),
            description: homePage.shape.description.describe(
              "The search result description (about 155 characters at most).",
            ),
          })
          .optional()
          .describe(
            "The home page's title and description; the title is the locale's word for home (Hjem) when absent.",
          ),
      }),
      output: siteOutput,
      annotations: annotations.create,
    },
    async ({ theme: tokens, homePage: homeInput, ...input }) => {
      const chosen = tokens ?? templates[input.templateId]?.defaultTheme;
      const site = await createSite(deps, principal, {
        ...input,
        ...(chosen && { theme: chosen }),
        ...(homeInput && { home: homeInput }),
      });
      const [home] = await listPages(deps, principal, site.id);
      return {
        summary: `Created site ${site.name} (${site.id}); home page ${home?.id} at revision ${home?.revision}.`,
        data: {
          site: { ...located(site), settings: site.settings },
          homePage: home ? { id: home.id, path: home.path, revision: home.revision } : null,
        },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_get_site",
    {
      title: "Get a site",
      description:
        "A site's settings, its pages (id, path, title, revision, section outline), the draft revision, the published snapshot and the address it is served on.",
      input: z.strictObject({ siteId }),
      output: siteOutput,
      annotations: annotations.read,
    },
    async ({ siteId: id }) => {
      const site = await getSite(deps, principal, id);
      const [pages, snapshots] = await Promise.all([
        listPages(deps, principal, id),
        listSnapshots(deps, principal, id),
      ]);
      const published = snapshots.find((s) => s.isPublished) ?? null;
      return {
        summary: `${site.name}: ${pages.length} pages, draft revision ${site.draftRevision}, ${published ? `published snapshot ${published.number}` : "not published"}.`,
        data: {
          site: { ...located(site), claimedAt: site.claimedAt, settings: site.settings },
          pages: pages.map(pageOutline),
          published,
        },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_update_site_settings",
    {
      title: "Update site settings",
      description:
        "Changes site settings: name, template, locale, further languages, theme, business details, favicon, SEO, redirects, files at fixed addresses, header and footer. Each key you send replaces that whole setting (send the complete theme or business details); null removes an optional one; keys you leave out stay. draftRevision is optional and changes with every change to the draft, pages included: send it from forge_get_site to refuse the change when the draft changed since, or leave it out to apply the change.",
      input: z.strictObject({
        siteId,
        draftRevision: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe(
            "The site's draftRevision from forge_get_site or a revision_conflict error. Send it to refuse the change when the draft changed since you read it.",
          ),
        settings: z
          .strictObject({
            name: siteSettingsSchema.shape.name,
            templateId: siteSettingsSchema.shape.templateId,
            locale: siteSettingsSchema.shape.locale,
            theme,
            ...Object.fromEntries(
              Object.entries(settingFields).map(([key, schema]) => [key, schema.nullable()]),
            ),
          })
          .partial(),
      }),
      output: siteOutput,
      annotations: annotations.update,
    },
    async ({ siteId: id, draftRevision, settings }) => {
      const site = await updateSiteSettings(deps, principal, id, {
        ...(draftRevision !== undefined && { draftRevision }),
        settings,
      });
      return {
        summary: `Updated ${Object.keys(settings).join(", ")}; draft revision ${site.draftRevision}.`,
        data: { site: { ...siteSummary(site), settings: site.settings } },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_list_domains",
    {
      title: "List a site's domains",
      description:
        "The site's own domains with their kind, status (pending, active, failed), which one is primary, and the DNS records the owner must create. A `custom` domain is the owner's hostname at their own DNS provider; a `zone` domain lies in Web Forge's own Cloudflare zones, whose DNS Web Forge manages, so it has no records to create; an `external` domain is the sites domain or a name under it, which Web Forge only stores while its DNS is set up outside Web Forge. The owner adds and removes custom domains in the Studio once they have claimed the site, and a platform admin adds zone and external domains; tell the owner which records to create when a custom domain is pending.",
      input: z.strictObject({ siteId }),
      output: z.looseObject({ domains: z.array(z.looseObject({ hostname: z.string() })) }),
      annotations: annotations.read,
    },
    async ({ siteId: id }) => {
      const { domains, configured } = await listDomains(deps, principal, id);
      const primary = domains.find((d) => d.isPrimary);
      return {
        summary: `${domains.length} domains${primary ? `, primary ${primary.hostname}` : ""}${configured ? "" : "; custom domains are not set up on this server"}.`,
        data: { domains, configured },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_archive_site",
    {
      title: "Archive a site",
      description:
        "Archives a site: it stops being served and every change is refused afterwards; it stays readable. Needs the workspace:admin scope.",
      input: z.strictObject({ siteId }),
      output: siteOutput,
      annotations: annotations.remove,
    },
    async ({ siteId: id }) => {
      const site = await archiveSite(deps, principal, id);
      return { summary: `Archived ${site.name}.`, data: { site: siteSummary(site) } };
    },
  );
}
