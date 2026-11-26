import { and, eq, type Site, siteMembers, sites } from "@forge/db";
import { AppError } from "../errors";
import { type DbOrTx, isUuid } from "../services/db";
import { type Principal, type Scope, type SiteAction, scopeForAction } from "./principal";

export type SiteRow = Site;

/** What each member role may do. Owners may do everything. */
const roleActions: Record<"owner" | "editor", ReadonlySet<SiteAction>> = {
  owner: new Set<SiteAction>(["read", "write", "media", "publish", "manage_members"]),
  editor: new Set<SiteAction>(["read", "write", "media", "publish"]),
};

const notFound = () => new AppError("not_found", "Site not found");

/**
 * The site, when the principal may do `action` with it.
 *
 * Throws `not_found` when the site does not exist or the principal may not see it,
 * so a site's existence is never revealed, and `forbidden` when it may see the site
 * but not do the action. An archived site allows `read` only, and `action` too with
 * `allowArchived`.
 */
export async function authorizeSite(
  db: DbOrTx,
  principal: Principal,
  siteId: string,
  action: SiteAction,
  options: { allowArchived?: boolean } = {},
): Promise<SiteRow> {
  if (!isUuid(siteId)) throw notFound();
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId)).limit(1);
  if (!site) throw notFound();

  if (principal.kind === "api_key") {
    if (site.workspaceId !== principal.workspaceId) throw notFound();
    if (principal.siteId !== null && principal.siteId !== site.id) throw notFound();
    const scope = scopeForAction[action];
    if (!principal.scopes.includes(scope))
      throw new AppError("forbidden", `The API key lacks the scope ${scope}`, {
        reason: "missing_scope",
        scope,
      });
  } else if (!principal.isPlatformAdmin) {
    const [member] = await db
      .select({ role: siteMembers.role })
      .from(siteMembers)
      .where(and(eq(siteMembers.siteId, site.id), eq(siteMembers.userId, principal.userId)))
      .limit(1);
    if (!member) throw notFound();
    if (!roleActions[member.role].has(action))
      throw new AppError("forbidden", `A site ${member.role} may not ${action}`, {
        reason: "role",
        role: member.role,
      });
  }

  if (site.status === "archived" && action !== "read" && !options.allowArchived)
    throw new AppError("forbidden", "The site is archived", { reason: "site_archived" });
  return site;
}

/**
 * The site, when the principal may read its published content: a key with
 * `content:read` or `sites:read`, or a person who may read the site.
 */
export async function authorizeContentRead(
  db: DbOrTx,
  principal: Principal,
  siteId: string,
): Promise<SiteRow> {
  if (principal.kind === "api_key" && principal.scopes.includes("content:read")) {
    if (!isUuid(siteId)) throw notFound();
    const [site] = await db.select().from(sites).where(eq(sites.id, siteId)).limit(1);
    if (!site || site.workspaceId !== principal.workspaceId) throw notFound();
    if (principal.siteId !== null && principal.siteId !== site.id) throw notFound();
    return site;
  }
  return authorizeSite(db, principal, siteId, "read");
}

/** Refuses API keys: for what only a person signed in to the Studio does. */
export function requirePerson(principal: Principal): Extract<Principal, { kind: "user" }> {
  if (principal.kind !== "user")
    throw new AppError("forbidden", "Only a person signed in to the Studio may do this", {
      reason: "people_only",
    });
  return principal;
}

/** Refuses a key without `scope`. People pass: what they may do is decided per site. */
export function requireScope(principal: Principal, scope: Scope): void {
  if (principal.kind === "api_key" && !principal.scopes.includes(scope))
    throw new AppError("forbidden", `The API key lacks the scope ${scope}`, {
      reason: "missing_scope",
      scope,
    });
}
