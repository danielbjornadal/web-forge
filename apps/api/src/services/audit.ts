import { auditLog } from "@forge/db";
import { type Actor, actorId } from "../auth/principal";
import type { DbOrTx } from "./db";

export type AuditEntryInput = {
  actor: Actor;
  /** Defaults to the API key's workspace. */
  workspaceId?: string | null;
  siteId?: string | null;
  /** `<resource>.<verb>`, such as `page.create` or `site.publish`. */
  action: string;
  /** Ids and counts only: never secrets, content or personal data. */
  details?: Record<string, unknown>;
};

/** Writes an audit entry. Call it with the transaction of the change it records. */
export async function recordAudit(db: DbOrTx, entry: AuditEntryInput): Promise<void> {
  const { actor } = entry;
  await db.insert(auditLog).values({
    actorKind: actor.kind,
    actorId: actorId(actor),
    workspaceId: entry.workspaceId ?? (actor.kind === "api_key" ? actor.workspaceId : null),
    siteId: entry.siteId ?? null,
    action: entry.action,
    details: entry.details ?? {},
  });
}
