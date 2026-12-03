import { and, eq, type memberRoles, type Site, siteMembers, sites } from "@forge/db";
import { AppError } from "../errors";
import { type DbOrTx, isUuid } from "../services/db";
import {
  type Principal,
  type Scope,
  type SiteAction,
  scopeForAction,
  siteActions,
} from "./principal";

export type SiteRow = Site;

/** What each member role may do; a member may do what any of their roles allows. */
const roleActions: Record<(typeof memberRoles)[number], ReadonlySet<SiteAction>> = {
  owner: new Set(siteActions),
  editor: new Set<SiteAction>(["read", "write", "media", "publish", "inbox", "bookings_setup"]),
  staff: new Set<SiteAction>(["read", "inbox", "bookings"]),
};

const notFound = () => new AppError("not_found", "Site not found");

type Allowed = { actions: SiteAction[]; roles: (typeof memberRoles)[number][] | null };

/** What the principal may do with the site, or null when it may not see it. */
async function allowedActions(
  db: DbOrTx,
  principal: Principal,
  site: SiteRow,
): Promise<Allowed | null> {
  if (principal.kind === "api_key") {
    if (site.workspaceId !== principal.workspaceId) return null;
    if (principal.siteId !== null && principal.siteId !== site.id) return null;
    const actions = siteActions.filter((a) => principal.scopes.includes(scopeForAction[a]));
    return { actions, roles: null };
  }
  if (principal.isPlatformAdmin) return { actions: [...siteActions], roles: null };
  const [member] = await db
    .select({ roles: siteMembers.roles })
    .from(siteMembers)
    .where(and(eq(siteMembers.siteId, site.id), eq(siteMembers.userId, principal.userId)))
    .limit(1);
  if (!member) return null;
  const actions = siteActions.filter((a) => member.roles.some((r) => roleActions[r].has(a)));
  return { actions, roles: member.roles };
}

/**
 * The site actions the principal's roles or scopes allow. Throws `not_found` like
 * `authorizeSite` when it may not see the site.
 */
export async function siteActionsOf(
  db: DbOrTx,
  principal: Principal,
  site: SiteRow,
): Promise<SiteAction[]> {
  const allowed = await allowedActions(db, principal, site);
  if (!allowed) throw notFound();
  return allowed.actions;
}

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

  const allowed = await allowedActions(db, principal, site);
  if (!allowed) throw notFound();
  if (!allowed.actions.includes(action)) {
    if (allowed.roles === null) {
      const scope = scopeForAction[action];
      throw new AppError("forbidden", `The API key lacks the scope ${scope}`, {
        reason: "missing_scope",
        scope,
      });
    }
    throw new AppError("forbidden", `The member's roles do not allow ${action}`, {
      reason: "role",
      roles: allowed.roles,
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
