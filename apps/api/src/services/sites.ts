import {
  and,
  desc,
  domains,
  eq,
  inArray,
  isLive,
  like,
  media,
  newPreviewToken,
  or,
  pages,
  type Site,
  type SQL,
  siteHostLabel,
  siteMembers,
  sites,
  snapshots,
  sql,
  workspaces,
} from "@forge/db";
import {
  defaultThemeTokens,
  type Issue,
  type MediaVariant,
  pageSchema,
  type SiteLocale,
  type SiteSettings,
  siteLocales,
  siteSettingsSchema,
  slugSchema,
  themeTokensSchema,
} from "@forge/schema";
import { z } from "zod";
import { authorizeSite, requireScope, siteActionsOf } from "../auth/authorize";
import type { Principal, SiteAction } from "../auth/principal";
import { AppError } from "../errors";
import { recordAudit } from "./audit";
import { sectionIssues, throwIfIssues } from "./content-rules";
import { pgErrorCode, type Tx, UNIQUE_VIOLATION } from "./db";
import type { ServiceDeps } from "./deps";
import { releaseSiteDomains } from "./domains";
import { touchDraft } from "./draft";
import { moduleAccess, requirePlan, requireRoom } from "./entitlements";
import { builtInReservedSlugs, newSectionId, slugify } from "./ids";

export type SiteView = {
  id: string;
  workspaceId: string;
  slug: string;
  name: string;
  status: Site["status"];
  templateId: string;
  settings: SiteSettings;
  draftRevision: number;
  publishedSnapshotId: string | null;
  /**
   * The first label of the site's hostname under the sites domain: the slug of a live
   * site, `<slug>-<preview token>` of any other.
   */
  hostLabel: string;
  claimedAt: string | null;
  /**
   * Since when the site is live: open to search engines on its own domain, sending its
   * e-mail and taking bookings. Null while it is private or archived.
   */
  liveAt: string | null;
  /** When the screenshot of the home page was taken; null when there is none. */
  thumbnailAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export function siteView(row: Site): SiteView {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    slug: row.slug,
    name: row.name,
    status: row.status,
    templateId: row.settings.templateId,
    settings: row.settings,
    draftRevision: row.draftRevision,
    publishedSnapshotId: row.publishedSnapshotId,
    hostLabel: siteHostLabel(row),
    claimedAt: row.claimedAt?.toISOString() ?? null,
    liveAt: isLive(row) ? (row.liveAt?.toISOString() ?? null) : null,
    thumbnailAt: row.thumbnailAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const homeTitles: Record<SiteLocale, string> = {
  "nb-NO": "Hjem",
  "nn-NO": "Heim",
  "en-GB": "Home",
  "sv-SE": "Hem",
  "da-DK": "Hjem",
  "de-DE": "Startseite",
  "fr-FR": "Accueil",
  "es-ES": "Inicio",
  "pl-PL": "Strona główna",
};

/** 63 characters of a hostname label, less `-<preview token>`. */
const SLUG_MAX_LENGTH = 54;
/** Room for the suffix `freeSlug` may add: `-999`, or a hyphen and 6 random characters. */
const GENERATED_SLUG_MAX_LENGTH = SLUG_MAX_LENGTH - 7;

export const createSiteInputSchema = z.strictObject({
  name: z.string().min(1).max(120),
  /** Generated from the name when absent; room is left for `-<preview token>` in a hostname label. */
  slug: slugSchema.max(SLUG_MAX_LENGTH).optional(),
  templateId: slugSchema.default("classic"),
  locale: z.enum(siteLocales).default("nb-NO"),
  theme: themeTokensSchema.optional(),
  /** Further settings: business details, seo, redirects, header, footer. */
  settings: z.record(z.string(), z.unknown()).optional(),
  /** The home page's title and description; the title is the locale's word for home when absent. */
  home: z
    .strictObject({ title: pageSchema.shape.title, description: pageSchema.shape.description })
    .optional(),
  /** The workspace of the site; only platform admins name one, keys use their own. */
  workspaceId: z.uuid().optional(),
});

export type CreateSiteInput = z.input<typeof createSiteInputSchema>;

/**
 * Validates complete settings: their shape, a known template and the header and footer
 * props. A header or footer sent without an id gets one.
 */
async function checkSettings(
  deps: Pick<ServiceDeps, "templates">,
  tx: Tx,
  siteId: string,
  candidate: Record<string, unknown>,
): Promise<SiteSettings> {
  const withIds = { ...candidate };
  for (const key of ["header", "footer"] as const) {
    const section = withIds[key];
    if (section && typeof section === "object" && !Array.isArray(section) && !("id" in section))
      withIds[key] = { id: newSectionId(), ...section };
  }
  const settings = siteSettingsSchema.parse(withIds);
  const seen = new Set<string>([settings.locale]);
  for (const [index, { locale }] of (settings.languages ?? []).entries()) {
    if (seen.has(locale))
      throw new AppError("validation_failed", `The site has the language ${locale} already`, [
        {
          path: ["languages", index, "locale"],
          message:
            locale === settings.locale
              ? "The main language cannot be a further language too"
              : "A language is listed once",
        },
      ]);
    seen.add(locale);
  }
  if (!deps.templates.ids.includes(settings.templateId))
    throw new AppError("validation_failed", `Unknown template ${settings.templateId}`, [
      { path: ["templateId"], message: `Known templates: ${deps.templates.ids.join(", ")}` },
    ]);
  const issues: Issue[] = [];
  for (const key of ["header", "footer"] as const) {
    const section = settings[key];
    if (section) issues.push(...(await sectionIssues(tx, siteId, section, [key])));
  }
  throwIfIssues(issues, "The header or footer is invalid");
  return settings;
}

function isReserved(deps: Pick<ServiceDeps, "sites">, slug: string): boolean {
  return builtInReservedSlugs.includes(slug) || deps.sites.reservedSlugs.includes(slug);
}

/** Whether `<slug>.<sites domain>` is a domain of a site, which the renderer serves before the slug. */
async function slugHeldByDomain(
  deps: Pick<ServiceDeps, "sites">,
  tx: Tx,
  slug: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: domains.id })
    .from(domains)
    .where(eq(domains.hostname, `${slug}.${deps.sites.domain}`))
    .limit(1);
  return row !== undefined;
}

async function freeSlug(deps: Pick<ServiceDeps, "sites">, tx: Tx, base: string): Promise<string> {
  const stem = base || "site";
  const suffix = `.${deps.sites.domain}`;
  const rows = await tx
    .select({ slug: sites.slug })
    .from(sites)
    .where(or(eq(sites.slug, stem), like(sites.slug, `${stem}-%`)));
  const held = await tx
    .select({ hostname: domains.hostname })
    .from(domains)
    .where(
      or(eq(domains.hostname, `${stem}${suffix}`), like(domains.hostname, `${stem}-%${suffix}`)),
    );
  const taken = new Set([
    ...rows.map((r) => r.slug),
    ...held.map((d) => d.hostname.slice(0, -suffix.length)),
  ]);
  if (isReserved(deps, stem)) taken.add(stem);
  if (!taken.has(stem)) return stem;
  for (let n = 2; n < 1000; n++) if (!taken.has(`${stem}-${n}`)) return `${stem}-${n}`;
  return `${stem}-${newPreviewToken().slice(0, 6)}`;
}

/** Creates a site with a home page, in the key's workspace (platform admins name one). */
export async function createSite(
  deps: Pick<ServiceDeps, "db" | "templates" | "sites">,
  principal: Principal,
  input: CreateSiteInput,
): Promise<SiteView> {
  const data = createSiteInputSchema.parse(input);
  if (data.slug && isReserved(deps, data.slug))
    throw new AppError("conflict", `The slug ${data.slug} is reserved`, {
      field: "slug",
      reason: "slug_reserved",
    });
  let workspaceId: string;
  if (principal.kind === "api_key") {
    requireScope(principal, "sites:write");
    if (principal.siteId !== null)
      throw new AppError("forbidden", "A key limited to one site cannot create sites", {
        reason: "site_scoped_key",
      });
    workspaceId = principal.workspaceId;
  } else {
    if (!principal.isPlatformAdmin || !data.workspaceId)
      throw new AppError("forbidden", "Only platform admins create sites, in a named workspace");
    workspaceId = data.workspaceId;
  }

  const create = () =>
    deps.db.transaction(async (tx) => {
      const [workspace] = await tx
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId));
      if (!workspace) throw new AppError("not_found", "Workspace not found");
      if (data.slug && (await slugHeldByDomain(deps, tx, data.slug)))
        throw new AppError("conflict", `The slug ${data.slug} is taken`, { field: "slug" });
      const slug =
        data.slug ?? (await freeSlug(deps, tx, slugify(data.name, GENERATED_SLUG_MAX_LENGTH)));
      const siteId = crypto.randomUUID();
      const settings = await checkSettings(deps, tx, siteId, {
        ...data.settings,
        name: data.name,
        templateId: data.templateId,
        locale: data.locale,
        theme: data.theme ?? defaultThemeTokens,
      });
      const [row] = await tx
        .insert(sites)
        .values({
          id: siteId,
          workspaceId,
          slug,
          name: settings.name,
          settings,
          previewToken: newPreviewToken(),
        })
        .returning();
      if (!row) throw new Error("Insert returned no row");
      const [home] = await tx
        .insert(pages)
        .values({
          siteId,
          path: "/",
          title: data.home?.title ?? homeTitles[settings.locale],
          doc: {
            ...(data.home?.description !== undefined && { description: data.home.description }),
            sections: [],
          },
          position: 0,
        })
        .returning({ id: pages.id });
      await recordAudit(tx, {
        actor: principal,
        workspaceId,
        siteId,
        action: "site.create",
        details: { slug, templateId: settings.templateId, homePageId: home?.id },
      });
      return siteView(row);
    });

  try {
    return await create();
  } catch (error) {
    if (pgErrorCode(error) !== UNIQUE_VIOLATION) throw error;
    if (data.slug)
      throw new AppError("conflict", `The slug ${data.slug} is taken`, { field: "slug" });
    return create();
  }
}

/** The site, with the actions the principal's roles or scopes allow on it and what its plan holds. */
export async function getSite(
  deps: Pick<ServiceDeps, "db" | "plans">,
  principal: Principal,
  siteId: string,
): Promise<
  SiteView & { actions: SiteAction[]; modules: Awaited<ReturnType<typeof moduleAccess>> }
> {
  const site = await authorizeSite(deps.db, principal, siteId, "read");
  return {
    ...siteView(site),
    actions: await siteActionsOf(deps.db, principal, site),
    modules: await moduleAccess(deps, site),
  };
}

/** A site in a list, with what tells it apart at a glance. */
export type SiteListEntry = SiteView & {
  /** When the published snapshot was published; null for a site that is not published. */
  publishedAt: string | null;
  /** The hostname of the site's active primary domain. */
  primaryDomain: string | null;
  /** The favicon's media item and its smallest WebP copy; `variant` is null for a file without copies, such as an SVG. */
  favicon: { mediaId: string; variant: string | null } | null;
};

/** The file name of the smallest WebP copy, as the media content route takes it. */
function smallestWebp(variants: MediaVariant[]): string | null {
  const [smallest] = variants.filter((v) => v.format === "webp").sort((a, b) => a.width - b.width);
  return smallest?.storageKey.split("/").pop() ?? null;
}

/** The sites the principal may read: a key's workspace (or its one site), a person's memberships. */
export async function listSites(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
): Promise<SiteListEntry[]> {
  let where: SQL | undefined;
  if (principal.kind === "api_key") {
    requireScope(principal, "sites:read");
    where =
      principal.siteId === null
        ? eq(sites.workspaceId, principal.workspaceId)
        : and(eq(sites.workspaceId, principal.workspaceId), eq(sites.id, principal.siteId));
  } else if (!principal.isPlatformAdmin) {
    where = inArray(
      sites.id,
      deps.db
        .select({ siteId: siteMembers.siteId })
        .from(siteMembers)
        .where(eq(siteMembers.userId, principal.userId)),
    );
  }
  const rows = await deps.db
    .select({
      site: sites,
      publishedAt: snapshots.createdAt,
      primaryDomain: domains.hostname,
      faviconId: media.id,
      faviconVariants: media.variants,
    })
    .from(sites)
    .leftJoin(
      snapshots,
      and(eq(snapshots.siteId, sites.id), eq(snapshots.id, sites.publishedSnapshotId)),
    )
    .leftJoin(
      domains,
      and(eq(domains.siteId, sites.id), eq(domains.isPrimary, true), eq(domains.status, "active")),
    )
    .leftJoin(
      media,
      and(
        eq(media.siteId, sites.id),
        eq(sql`${media.id}::text`, sql`${sites.settings}->'favicon'->>'mediaId'`),
      ),
    )
    .where(where)
    .orderBy(desc(sites.createdAt));
  return rows.map((r) => ({
    ...siteView(r.site),
    publishedAt: r.publishedAt?.toISOString() ?? null,
    primaryDomain: r.primaryDomain,
    favicon: r.faviconId
      ? { mediaId: r.faviconId, variant: smallestWebp(r.faviconVariants ?? []) }
      : null,
  }));
}

export const updateSettingsInputSchema = z.strictObject({
  /** The `draftRevision` the writer read; a different current revision is a conflict. Without it the change applies. */
  draftRevision: z.number().int().nonnegative().optional(),
  /** Top-level settings to replace; `null` removes an optional one (business, seo, redirects, files, header, footer). */
  settings: z.record(z.string(), z.unknown()),
});

export type UpdateSettingsInput = z.input<typeof updateSettingsInputSchema>;

/** The site's languages, the main one included. */
export const languageCount = ({ languages }: Pick<SiteSettings, "languages">) =>
  1 + (languages?.length ?? 0);

/** Replaces top-level settings; when a draft revision is sent, only while it is still the current one. */
export async function updateSiteSettings(
  deps: Pick<ServiceDeps, "db" | "templates" | "plans">,
  principal: Principal,
  siteId: string,
  input: UpdateSettingsInput,
): Promise<SiteView> {
  const data = updateSettingsInputSchema.parse(input);
  await authorizeSite(deps.db, principal, siteId, "write");
  return deps.db.transaction(async (tx) => {
    const [current] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!current) throw new AppError("not_found", "Site not found");
    if (data.draftRevision !== undefined && current.draftRevision !== data.draftRevision)
      throw new AppError("revision_conflict", "The site changed since it was read", {
        currentRevision: current.draftRevision,
      });
    const merged: Record<string, unknown> = { ...current.settings };
    for (const [key, value] of Object.entries(data.settings)) {
      if (value === null) delete merged[key];
      else merged[key] = value;
    }
    const settings = await checkSettings(deps, tx, siteId, merged);
    if (languageCount(settings) > languageCount(current.settings))
      await requireRoom(deps.plans, current, "languages", () => languageCount(settings));
    await touchDraft(tx, siteId);
    const [row] = await tx
      .update(sites)
      .set({ settings, name: settings.name })
      .where(eq(sites.id, siteId))
      .returning();
    if (!row) throw new AppError("not_found", "Site not found");
    await recordAudit(tx, {
      actor: principal,
      workspaceId: row.workspaceId,
      siteId,
      action: "site.update_settings",
      details: { keys: Object.keys(data.settings) },
    });
    return siteView(row);
  });
}

/**
 * Makes a site live, or private again. A live site is open to search engines on its own
 * domain, answers on its slug, sends its e-mail and takes bookings, whether or not anyone has
 * claimed it. Of people, only a platform admin may: a claim makes a site live by itself. On a
 * deployment with plans, the site needs one before it goes live.
 */
export async function setSiteLive(
  deps: Pick<ServiceDeps, "db" | "clock" | "plans">,
  principal: Principal,
  siteId: string,
  live: boolean,
): Promise<SiteView> {
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  if (principal.kind === "user" && !principal.isPlatformAdmin)
    throw new AppError("forbidden", "Only a platform admin can make a site live or private", {
      reason: "platform_admin_only",
    });
  return deps.db.transaction(async (tx) => {
    const [current] = await tx.select().from(sites).where(eq(sites.id, site.id)).for("update");
    if (!current) throw new AppError("not_found", "Site not found");
    if ((current.liveAt !== null) === live) return siteView(current);
    if (live) requirePlan(deps.plans, current);
    const [row] = await tx
      .update(sites)
      .set({ liveAt: live ? deps.clock.now() : null })
      .where(eq(sites.id, site.id))
      .returning();
    if (!row) throw new AppError("not_found", "Site not found");
    await recordAudit(tx, {
      actor: principal,
      workspaceId: row.workspaceId,
      siteId: row.id,
      action: live ? "site.go_live" : "site.go_private",
    });
    // Domains are checked while the site is live; what was found before says nothing any more.
    await tx
      .update(domains)
      .set({ unreachableSince: null, unreachableReason: null })
      .where(eq(domains.siteId, row.id));
    return siteView(row);
  });
}

/**
 * Archives a site: it stays readable, and every other action is refused. Its custom
 * domains fail with `site_archived`.
 */
export async function archiveSite(
  deps: Pick<ServiceDeps, "db" | "logger">,
  principal: Principal,
  siteId: string,
): Promise<SiteView> {
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  const archived = await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(sites)
      .set({ status: "archived" })
      .where(eq(sites.id, site.id))
      .returning();
    if (!row) throw new AppError("not_found", "Site not found");
    await recordAudit(tx, {
      actor: principal,
      workspaceId: row.workspaceId,
      siteId: row.id,
      action: "site.archive",
      details: { previousStatus: site.status },
    });
    return siteView(row);
  });
  await releaseSiteDomains(deps, principal, site.id).catch((err: unknown) =>
    deps.logger.warn({ err, siteId: site.id }, "Releasing an archived site's domains failed"),
  );
  return archived;
}

/**
 * Restores an archived site: `claimed` when it was claimed, `draft` before, and live when it
 * was live. Its domains stay disconnected; they are removed and added again.
 */
export async function restoreSite(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
): Promise<SiteView> {
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members", {
    allowArchived: true,
  });
  if (site.status !== "archived")
    throw new AppError("conflict", "The site is not archived", { reason: "site_not_archived" });
  return deps.db.transaction(async (tx) => {
    const status = site.claimedAt ? "claimed" : "draft";
    const [row] = await tx
      .update(sites)
      .set({ status })
      .where(and(eq(sites.id, site.id), eq(sites.status, "archived")))
      .returning();
    if (!row)
      throw new AppError("conflict", "The site is not archived", { reason: "site_not_archived" });
    await recordAudit(tx, {
      actor: principal,
      workspaceId: row.workspaceId,
      siteId: row.id,
      action: "site.restore",
      details: { status },
    });
    return siteView(row);
  });
}

/**
 * Deletes an archived site for good: the site with everything that belongs to it, then its
 * files, so a site is never left without them. Only a platform admin and a key with
 * `sites:delete` may. A failure to remove the files is logged with the folder that holds them.
 * The audit log keeps its entries.
 */
export async function deleteSite(
  deps: Pick<ServiceDeps, "db" | "logger" | "storage">,
  principal: Principal,
  siteId: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "read");
  requireScope(principal, "sites:delete");
  if (principal.kind === "user" && !principal.isPlatformAdmin)
    throw new AppError("forbidden", "Only a platform admin can delete a site", {
      reason: "platform_admin_only",
    });
  if (site.status !== "archived")
    throw new AppError("conflict", "Archive the site before deleting it", {
      reason: "site_not_archived",
    });
  await deps.db.transaction(async (tx) => {
    const removed = await tx
      .delete(sites)
      .where(and(eq(sites.id, site.id), eq(sites.status, "archived")))
      .returning({ id: sites.id });
    if (removed.length === 0)
      throw new AppError("conflict", "The site is not archived", { reason: "site_not_archived" });
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "site.delete",
      details: { slug: site.slug, name: site.name },
    });
  });
  const prefix = `sites/${site.id}/`;
  await deps.storage
    .delete(await deps.storage.list(prefix))
    .catch((err: unknown) =>
      deps.logger.error({ err, siteId: site.id, prefix }, "Removing a deleted site's files failed"),
    );
}
