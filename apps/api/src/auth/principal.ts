export const scopes = [
  "sites:read",
  "sites:write",
  "media:write",
  "publish",
  "content:read",
  "workspace:admin",
] as const;

export type Scope = (typeof scopes)[number];

/** Who makes a request: an API key of a workspace, or a person signed in to the Studio. */
export type Principal =
  | { kind: "api_key"; keyId: string; workspaceId: string; scopes: Scope[]; siteId: string | null }
  | { kind: "user"; userId: string; email: string; isPlatformAdmin: boolean };

/** What a principal wants to do with a site. */
export type SiteAction = "read" | "write" | "media" | "publish" | "manage_members";

/** The scope an API key needs for each site action. */
export const scopeForAction: Record<SiteAction, Scope> = {
  read: "sites:read",
  write: "sites:write",
  media: "media:write",
  publish: "publish",
  manage_members: "workspace:admin",
};

/** Whom the audit log and snapshots name for an action: a principal, or the system (CLI, jobs). */
export type Actor = Principal | { kind: "system"; name: string };

export function actorId(actor: Actor): string {
  switch (actor.kind) {
    case "api_key":
      return actor.keyId;
    case "user":
      return actor.userId;
    case "system":
      return actor.name;
  }
}

/** `api_key:<id>`, `user:<id>` or `system:<name>`. */
export function actorLabel(actor: Actor): string {
  return `${actor.kind}:${actorId(actor)}`;
}
