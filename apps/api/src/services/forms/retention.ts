import { type Database, formSubmissions, lt, sql } from "@forge/db";
import type { Actor } from "../../auth/principal";
import type { Logger } from "../../logger";
import { recordAudit } from "../audit";

const DAY_MS = 86_400_000;
/** Key of the advisory lock that lets one purge run at a time across every API process. */
const PURGE_LOCK_KEY = 7_241_806_001;

/**
 * Deletes the submissions older than `retentionDays`. When another process is purging at
 * the same moment it does nothing and answers `skipped`.
 */
export async function purgeFormSubmissions(
  db: Database,
  options: { retentionDays: number; now: Date; actor: Actor },
): Promise<{ deleted: number; skipped: boolean }> {
  const before = new Date(options.now.getTime() - options.retentionDays * DAY_MS);
  return db.transaction(async (tx) => {
    const [lock] = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(${PURGE_LOCK_KEY}) as locked`,
    );
    if (!lock?.locked) return { deleted: 0, skipped: true };
    const deleted = await tx
      .delete(formSubmissions)
      .where(lt(formSubmissions.createdAt, before))
      .returning({ id: formSubmissions.id });
    if (deleted.length > 0)
      await recordAudit(tx, {
        actor: options.actor,
        action: "form_submission.purge",
        details: {
          deleted: deleted.length,
          retentionDays: options.retentionDays,
          before: before.toISOString(),
        },
      });
    return { deleted: deleted.length, skipped: false };
  });
}

/**
 * Purges old submissions a minute after start and then once a day. Returns a function
 * that stops the schedule.
 */
export function scheduleFormRetention(options: {
  db: Database;
  logger: Logger;
  retentionDays: number;
  now?: () => Date;
}): () => void {
  const now = options.now ?? (() => new Date());
  const run = () => {
    purgeFormSubmissions(options.db, {
      retentionDays: options.retentionDays,
      now: now(),
      actor: { kind: "system", name: "form-retention" },
    }).then(
      (result) => options.logger.info(result, "Form submission retention ran"),
      (error: unknown) => options.logger.error({ err: error }, "Form submission retention failed"),
    );
  };
  let daily: NodeJS.Timeout | undefined;
  const first = setTimeout(() => {
    run();
    daily = setInterval(run, DAY_MS);
    daily.unref();
  }, 60_000);
  first.unref();
  return () => {
    clearTimeout(first);
    clearInterval(daily);
  };
}
