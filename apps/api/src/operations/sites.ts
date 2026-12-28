import { defaultThemeTokens, siteLocales } from "@forge/schema";
import { templates } from "@forge/sections";
import { z } from "zod";
import { getAttention } from "../services/attention/attention";
import type { ServiceDeps } from "../services/deps";
import { listPages } from "../services/pages";
import { listSnapshots } from "../services/publish";
import {
  archiveSite,
  createSite,
  createSiteInputSchema,
  deleteSite,
  getSite,
  listSites,
  restoreSite,
  type SiteView,
  setSiteLive,
  updateSiteSettings,
} from "../services/sites";
import { siteId } from "./inputs";
import { operation, removal } from "./operation";
import { settingFields, settingsChange, theme } from "./site-settings";
import { pageOutline, siteSummary } from "./views";

/** Where the site answers under the sites domain. */
export const siteUrl = (site: Pick<SiteView, "hostLabel">, { sites }: Pick<ServiceDeps, "sites">) =>
  sites.urlTemplate.replace("{hostLabel}", site.hostLabel);

const summary = (site: SiteView, deps: ServiceDeps) => ({
  ...siteSummary(site),
  url: siteUrl(site, deps),
});

const site = {
  id: "8f7c1a52-52a5-4a43-9b8e-0f1f5f0f2a10",
  slug: "frisor-bryggen",
  name: "Frisør Bryggen",
  status: "draft" as const,
  liveAt: "2030-01-05T09:00:00.000Z",
  templateId: "classic",
  locale: "nb-NO" as const,
  draftRevision: 12,
  publishedSnapshotId: "3b0f3c0a-7a55-4d4e-8d5c-6f3b2a1c0d9e",
  createdAt: "2030-01-02T09:00:00.000Z",
  updatedAt: "2030-01-05T09:00:00.000Z",
  url: "https://frisor-bryggen.example.com",
};

const settings = {
  name: site.name,
  templateId: site.templateId,
  locale: site.locale,
  theme: defaultThemeTokens,
};

const page = {
  id: "c1d8f7f6-31a7-4a57-8f7f-6f0a4b6a9d01",
  path: "/",
  title: "Hjem",
  position: 0,
  revision: 3,
  sections: [{ id: "hero", type: "hero", variant: "centered" }],
};

export const exampleSnapshot = {
  id: site.publishedSnapshotId,
  number: 4,
  createdBy: "api_key:5f0c…",
  createdAt: "2030-01-05T09:00:00.000Z",
  isPublished: true,
};

const home = createSiteInputSchema.shape.home;

const newSiteSettings = z.object({
  settings: z.strictObject(settingFields).partial().optional(),
});

/** Sites as a whole: their settings, whether they are served, and what needs attention. */
export const siteOperations = [
  operation({
    name: "listSites",
    route: "GET /sites",
    agents: "read",
    description:
      "The sites the API key can reach, newest first. status is draft, claimed or archived; liveAt, publishedSnapshotId, publishedAt and primaryDomain are null when the site is private, unpublished or without one. Needs sites:read.",
    input: z.strictObject({}),
    run: async ({ deps, principal }) => ({ sites: await listSites(deps, principal) }),
    answer: ({ sites }, { deps }) => ({
      sites: sites.map((entry) => ({
        ...summary(entry, deps),
        publishedAt: entry.publishedAt,
        primaryDomain: entry.primaryDomain,
      })),
    }),
    example: {
      sites: [{ ...site, publishedAt: site.updatedAt, primaryDomain: "www.frisorbryggen.no" }],
    },
  }),
  operation({
    name: "createSite",
    route: "POST /sites",
    agents: "write",
    module: null,
    status: 201,
    description: `Creates a site with an empty home page at /. locale is the language of its content (nb-NO is bokmål, nn-NO nynorsk), theme the template's own when absent, and home the home page's title and description for search results. Settings can also be changed later with updateSiteSettings. Needs sites:write.`,
    input: z.strictObject({
      name: createSiteInputSchema.shape.name.describe("the business's name as it should appear"),
      slug: createSiteInputSchema.shape.slug.describe("for addresses; made from the name"),
      templateId: z
        .enum(Object.keys(templates) as [string, ...string[]])
        .default(createSiteInputSchema.shape.templateId.parse(undefined)),
      locale: z.enum(siteLocales).default("nb-NO"),
      theme: theme.optional(),
      settings: z
        .record(z.string(), z.unknown())
        .optional()
        .describe(`as in updateSiteSettings: ${Object.keys(settingFields).join(", ")}`),
      home,
    }),
    prepare: (input) => {
      const chosen = input.theme ?? templates[input.templateId]?.defaultTheme;
      return { ...input, ...newSiteSettings.parse(input), ...(chosen && { theme: chosen }) };
    },
    run: async ({ deps, principal }, input) => ({
      site: await createSite(deps, principal, input),
    }),
    answer: async ({ site: created }, { deps, principal }) => {
      const pages = await listPages(deps, principal, created.id);
      return { site: summary(created, deps), pages: pages.map(pageOutline) };
    },
    example: { site, pages: [page] },
  }),
  operation({
    name: "getSite",
    route: "GET /sites/:siteId",
    agents: "read",
    description:
      "A site with its settings, the outline of its pages, the published snapshot (null when unpublished) and actions, what the key may do with it: read, write, media, publish, manage_members (domains, claim links and archiving too), inbox (messages), bookings (customers too) and bookings_setup. modules is what its plan lets it use: on, off, or read_only when it still holds something of a module that is off. settings also holds business, seo, redirects, header, footer, favicon, files and languages when set. Needs sites:read.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => ({
      site: await getSite(deps, principal, input.siteId),
    }),
    answer: async ({ site: found }, { deps, principal }) => {
      const pages = await listPages(deps, principal, found.id);
      const snapshots = await listSnapshots(deps, principal, found.id);
      return {
        site: {
          ...summary(found, deps),
          claimedAt: found.claimedAt,
          actions: found.actions,
          modules: found.modules,
          settings: found.settings,
        },
        pages: pages.map(pageOutline),
        published: snapshots.find((snapshot) => snapshot.isPublished) ?? null,
      };
    },
    example: {
      site: {
        ...site,
        claimedAt: "2030-01-04T09:00:00.000Z",
        actions: ["read"],
        modules: {
          contactForm: "on",
          customers: "on",
          booking: "on",
          feedback: "off",
          dataSources: "off",
          customSections: "off",
        },
        settings,
      },
      pages: [page],
      published: exampleSnapshot,
    },
  }),
  operation({
    name: "updateSiteSettings",
    route: "PATCH /sites/:siteId/settings",
    agents: "write",
    module: null,
    description:
      "Changes a site's settings, such as its theme, header, or business details with opening hours. Each key sent replaces that whole setting, so send a complete theme or business; null removes an optional one. draftRevision, from getSite, refuses the change when the draft changed since. Needs sites:write.",
    input: z.strictObject({
      siteId,
      draftRevision: z.number().int().nonnegative().optional(),
      settings: settingsChange,
    }),
    run: async ({ deps, principal }, { siteId: id, ...input }) => ({
      site: await updateSiteSettings(deps, principal, id, input),
    }),
    answer: ({ site: changed }, { deps }) => ({ site: summary(changed, deps) }),
    example: { site },
  }),
  operation({
    name: "makeSiteLive",
    route: "POST /sites/:siteId/live",
    agents: "confirm",
    module: null,
    description:
      "Makes a site live, claimed or not: search engines may show it on its own domain, it answers on its slug, sends its e-mail and takes bookings when they are on. Claiming does so by itself. Publish first, give it a plan with setSitePlan where there are plans, and only when the business has agreed to use the site. Needs workspace:admin.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => ({
      site: await setSiteLive(deps, principal, input.siteId, true),
    }),
    answer: ({ site: changed }, { deps }) => ({ site: summary(changed, deps) }),
    example: { site },
  }),
  operation({
    name: "makeSitePrivate",
    route: "DELETE /sites/:siteId/live",
    agents: "confirm",
    module: null,
    description:
      "Makes a live site private: only its unguessable address and its domains answer, search engines are told to stay away, and it sends no e-mail and takes no bookings. Needs workspace:admin.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => ({
      site: await setSiteLive(deps, principal, input.siteId, false),
    }),
    answer: ({ site: changed }, { deps }) => ({ site: summary(changed, deps) }),
    example: { site },
  }),
  operation({
    name: "archiveSite",
    route: "POST /sites/:siteId/archive",
    agents: "confirm",
    module: null,
    description:
      "Takes a site offline: it stops being served and can only be read. restoreSite brings it back, without its domains. Needs workspace:admin.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => ({
      site: await archiveSite(deps, principal, input.siteId),
    }),
    answer: ({ site: changed }, { deps }) => ({ site: summary(changed, deps) }),
    example: { site },
  }),
  operation({
    name: "restoreSite",
    route: "POST /sites/:siteId/restore",
    agents: "confirm",
    module: null,
    description:
      "Brings an archived site back, claimed and live as it was. Its domains stay failed: remove them and add them again. Needs workspace:admin.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => ({
      site: await restoreSite(deps, principal, input.siteId),
    }),
    answer: ({ site: changed }, { deps }) => ({ site: summary(changed, deps) }),
    example: { site },
  }),
  removal({
    name: "deleteSite",
    route: "DELETE /sites/:siteId",
    description:
      "Deletes an archived site for good, with its pages, media, snapshots, members, domains, messages, bookings and customers. Nothing brings it back: do it only when asked to delete this site, not merely to take it offline. Needs sites:read and sites:delete.",
    input: z.strictObject({ siteId }),
    run: ({ deps, principal }, input) => deleteSite(deps, principal, input.siteId),
  }),
  operation({
    name: "listAttention",
    route: "GET /attention",
    agents: "read",
    description:
      "What is wrong with the sites the key can reach; empty when nothing is. By kind: unreachable (a domain does not bring visitors to its site), hidden (a published site with its own domain is private), mail (e-mail that failed or is tried again) and requests (booking requests waiting long for an answer). Needs workspace:admin.",
    input: z.strictObject({}),
    run: ({ deps, principal }) => getAttention(deps, principal),
    example: {
      items: [
        {
          kind: "unreachable",
          site: { id: site.id, name: site.name },
          hostname: "www.frisorbryggen.no",
          reason: "no_answer",
          since: site.updatedAt,
        },
        { kind: "hidden", site: { id: site.id, name: site.name }, hostname: "www.fb.no" },
        {
          kind: "mail",
          site: { id: site.id, name: site.name },
          failed: 1,
          retrying: 0,
          since: site.updatedAt,
        },
        {
          kind: "requests",
          site: { id: site.id, name: site.name },
          waiting: 2,
          since: site.updatedAt,
        },
      ],
    },
  }),
];
