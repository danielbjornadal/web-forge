import {
  and,
  asc,
  eq,
  formSubmissions,
  gte,
  inArray,
  isLive,
  isNotNull,
  lt,
  lte,
  type OutgoingEmail,
  or,
  outgoingEmails,
  sites,
  sql,
} from "@forge/db";
import type { Logger } from "../../logger";
import type { DbOrTx } from "../db";
import type { ServiceDeps } from "../deps";
import { type Mailer, type MailMessage, mailErrorCode } from "../forms/mailer";

/**
 * Every e-mail goes through the table `outgoing_emails`: it is stored in the transaction of
 * what it is about, so neither exists without the other, and a worker sends it. A failed send
 * is tried again for about two days. A mail server that is down is told from one that refuses
 * an e-mail: it says nothing of the e-mail, so such a try does not count. The message is removed from the table once it is sent or
 * given up; what is left tells whether it went out.
 */

const MINUTE_MS = 60_000;
/** How long after each refusal of an e-mail the next try comes; one refused once more is given up. */
const RETRY_MINUTES = [1, 5, 15, 60, 180, 360, 720, 1440];
/** How long after a try that found the mail server down the next one comes, for two days. */
const SERVER_RETRY_MINUTES = 5;
const SERVER_RETRY_LIMIT_MS = 2 * 86_400_000;
/**
 * A send that has not finished after this long is taken for lost, as when the process died, and
 * tried again. Longer than the mailer's own time limits.
 */
const LEASE_MS = 5 * MINUTE_MS;
const POLL_INTERVAL_MS = 30_000;
const DAY_MS = 86_400_000;
const RETENTION_DAYS = 30;

export type MailAudience = OutgoingEmail["audience"];

export type NewMail = {
  message: MailMessage;
  audience: MailAudience;
  siteId?: string;
  bookingId?: string;
  submissionId?: string;
  /** When the e-mail has lost its point, such as a reminder once the appointment starts. */
  expiresAt?: Date;
  /** Of the e-mails queued with one key, only the first is kept. */
  dedupeKey?: string;
};

/**
 * Removes the e-mails to `audiences` about a booking that have not gone out, once a change of
 * the booking has made them wrong. Returns whom an e-mail was removed for.
 */
export async function dropBookingMail(
  tx: DbOrTx,
  bookingId: string,
  audiences: MailAudience[],
): Promise<MailAudience[]> {
  const dropped = await tx
    .delete(outgoingEmails)
    .where(
      and(
        eq(outgoingEmails.bookingId, bookingId),
        inArray(outgoingEmails.audience, audiences),
        inArray(outgoingEmails.status, ["pending", "failed"]),
      ),
    )
    .returning({ audience: outgoingEmails.audience });
  return dropped.map((row) => row.audience);
}

/**
 * What became of the e-mail to `audience` about the booking queued at `since`: `sent` once one
 * from then on has gone out, `pending` while it is tried and `failed` when it was given up.
 * Undefined once nothing is left of it.
 */
export async function bookingMailStatus(
  db: DbOrTx,
  bookingId: string,
  audience: MailAudience,
  since: Date,
): Promise<OutgoingEmail["status"] | undefined> {
  const rows = await db
    .select({ status: outgoingEmails.status })
    .from(outgoingEmails)
    .where(
      and(
        eq(outgoingEmails.bookingId, bookingId),
        eq(outgoingEmails.audience, audience),
        gte(outgoingEmails.createdAt, since),
      ),
    );
  const statuses = rows.map((row) => row.status);
  return statuses.find((status) => status === "sent") ?? statuses[0];
}

/**
 * Queues e-mails; call `wake` once the transaction has committed. An e-mail about a booking
 * takes the place of an earlier one to the same audience that has not gone out, so a late
 * confirmation never follows a cancellation.
 */
export async function queueMail(tx: DbOrTx, mails: NewMail[], now: Date): Promise<void> {
  for (const mail of mails) {
    if (mail.bookingId) await dropBookingMail(tx, mail.bookingId, [mail.audience]);
    await tx
      .insert(outgoingEmails)
      .values({ ...mail, nextAttemptAt: now, createdAt: now, updatedAt: now })
      .onConflictDoNothing({ target: outgoingEmails.dedupeKey });
  }
}

type DeliveryDeps = Pick<ServiceDeps, "db" | "clock"> & {
  mailer: Mailer;
  logger: Logger;
};

/**
 * When a failed e-mail is tried again; undefined when it is given up. `serverDown` tells that
 * the failure is not about the e-mail: the server did not answer, or refused the forge.
 */
function nextTry(
  row: OutgoingEmail,
  error: unknown,
  now: Date,
): { serverDown: boolean; minutes: number | undefined } {
  const { command, responseCode } = (error ?? {}) as { command?: unknown; responseCode?: unknown };
  if (command !== "RCPT TO" && command !== "DATA") {
    const given = now.getTime() - row.createdAt.getTime() < SERVER_RETRY_LIMIT_MS;
    return { serverDown: true, minutes: given ? SERVER_RETRY_MINUTES : undefined };
  }
  // No later try changes that an address does not exist.
  const final = command === "RCPT TO" && typeof responseCode === "number" && responseCode >= 500;
  return { serverDown: false, minutes: final ? undefined : RETRY_MINUTES[row.attempts - 1] };
}

/**
 * Takes the next e-mail that is due, the ones tried least first, so new e-mail does not wait
 * behind old failures. It counts the try and moves the next one past the lease in the same
 * statement, so no other process sends it meanwhile.
 */
async function takeDue(db: DeliveryDeps["db"], now: Date): Promise<OutgoingEmail | null> {
  const due = db
    .select({ id: outgoingEmails.id })
    .from(outgoingEmails)
    .where(and(eq(outgoingEmails.status, "pending"), lte(outgoingEmails.nextAttemptAt, now)))
    .orderBy(asc(outgoingEmails.attempts), asc(outgoingEmails.nextAttemptAt))
    .limit(1)
    .for("update", { skipLocked: true });
  const [row] = await db
    .update(outgoingEmails)
    .set({
      attempts: sql`${outgoingEmails.attempts} + 1`,
      nextAttemptAt: new Date(now.getTime() + LEASE_MS),
      updatedAt: now,
    })
    .where(sql`${outgoingEmails.id} = (${due})`)
    .returning();
  return row ?? null;
}

/** Stores how a try went, on the e-mail and on the contact form message it is about. */
async function record(
  db: DeliveryDeps["db"],
  row: OutgoingEmail,
  now: Date,
  outcome: Partial<OutgoingEmail> & Pick<OutgoingEmail, "status">,
): Promise<void> {
  const finished = outcome.status !== "pending";
  await db.transaction(async (tx) => {
    await tx
      .update(outgoingEmails)
      .set({ ...outcome, ...(finished && { message: null }), updatedAt: now })
      .where(eq(outgoingEmails.id, row.id));
    if (row.submissionId)
      await tx
        .update(formSubmissions)
        .set({ mailStatus: outcome.status, mailError: outcome.lastError ?? null })
        .where(eq(formSubmissions.id, row.submissionId));
  });
}

/** Why an e-mail that is due is not sent after all; null when it is. */
async function outdated(db: DeliveryDeps["db"], row: OutgoingEmail, now: Date) {
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) return "expired";
  if (!row.siteId) return null;
  const [site] = await db
    .select({ status: sites.status, liveAt: sites.liveAt })
    .from(sites)
    .where(eq(sites.id, row.siteId))
    .limit(1);
  return site && isLive(site) ? null : "site_not_live";
}

/** Sends every e-mail that is due, one after another, until the server is down or `signal` stops it. */
export async function deliverMail(
  deps: DeliveryDeps,
  signal?: AbortSignal,
): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  for (;;) {
    if (signal?.aborted) return result;
    const now = deps.clock.now();
    const row = await takeDue(deps.db, now);
    if (!row) return result;
    const logger = deps.logger.child({
      mailId: row.id,
      siteId: row.siteId,
      bookingId: row.bookingId,
      submissionId: row.submissionId,
      attempt: row.attempts,
    });
    const reason = await outdated(deps.db, row, now);
    if (reason || !row.message) {
      await record(deps.db, row, now, { status: "failed", lastError: reason });
      logger.warn({ reason }, "E-mail given up before it was sent");
      result.failed++;
      continue;
    }
    try {
      await deps.mailer.send({ ...row.message, id: row.id });
    } catch (error) {
      const lastError = mailErrorCode(error);
      const { serverDown, minutes } = nextTry(row, error, now);
      await record(
        deps.db,
        row,
        now,
        minutes === undefined
          ? { status: "failed", lastError }
          : {
              status: "pending",
              lastError,
              nextAttemptAt: new Date(now.getTime() + minutes * MINUTE_MS),
              ...(serverDown && { attempts: row.attempts - 1 }),
            },
      );
      logger.warn({ code: lastError, retryInMinutes: minutes ?? null }, "E-mail failed");
      result.failed++;
      // The others would fail alike; the next run finds out whether the server is back.
      if (serverDown) return result;
      continue;
    }
    await record(deps.db, row, now, { status: "sent", lastError: null, sentAt: now });
    logger.info("E-mail sent");
    result.sent++;
  }
}

/** An e-mail about a booking that has not gone out: still tried again, or given up. */
export type MailProblem = { to: MailAudience; status: "retrying" | "failed" };

/** The e-mails about each of the bookings that have failed at least once and not gone out. */
export async function bookingMailProblems(
  db: DbOrTx,
  bookingIds: string[],
): Promise<Map<string, MailProblem[]>> {
  const problems = new Map<string, MailProblem[]>();
  if (bookingIds.length === 0) return problems;
  const rows = await db
    .select({
      bookingId: outgoingEmails.bookingId,
      to: outgoingEmails.audience,
      status: outgoingEmails.status,
    })
    .from(outgoingEmails)
    .where(
      and(
        inArray(outgoingEmails.bookingId, bookingIds),
        or(
          eq(outgoingEmails.status, "failed"),
          and(eq(outgoingEmails.status, "pending"), isNotNull(outgoingEmails.lastError)),
        ),
      ),
    )
    .orderBy(asc(outgoingEmails.audience));
  for (const { bookingId, to, status } of rows) {
    if (!bookingId) continue;
    const list = problems.get(bookingId) ?? [];
    list.push({ to, status: status === "failed" ? "failed" : "retrying" });
    problems.set(bookingId, list);
  }
  return problems;
}

/** Deletes what is left of e-mails older than the retention period that are sent or given up. */
export async function purgeMail(db: DbOrTx, now: Date): Promise<{ deleted: number }> {
  const deleted = await db
    .delete(outgoingEmails)
    .where(
      and(
        inArray(outgoingEmails.status, ["sent", "failed"]),
        lt(outgoingEmails.createdAt, new Date(now.getTime() - RETENTION_DAYS * DAY_MS)),
      ),
    )
    .returning({ id: outgoingEmails.id });
  return { deleted: deleted.length };
}

/** Tells the worker that there is e-mail to send. */
export type MailWorker = { wake(): void };

/**
 * Sends due e-mail in this process: at once when woken, and every 30 seconds for the ones to
 * try again. Purges old rows once a day. `stop` waits for the e-mail being sent; the ones left
 * are sent by another process, or after the next start.
 */
export function startMailWorker(deps: DeliveryDeps): MailWorker & { stop(): Promise<void> } {
  let running: Promise<void> | null = null;
  let again = false;
  const stopping = new AbortController();
  const wake = () => {
    if (stopping.signal.aborted) return;
    if (running) {
      again = true;
      return;
    }
    running = deliverMail(deps, stopping.signal)
      .then(() => {})
      .catch((err: unknown) => deps.logger.error({ err }, "Sending e-mail failed"))
      .finally(() => {
        running = null;
        if (again) {
          again = false;
          wake();
        }
      });
  };
  const purge = () => {
    purgeMail(deps.db, deps.clock.now()).catch((err: unknown) =>
      deps.logger.error({ err }, "Purging old e-mail failed"),
    );
  };
  const poll = setInterval(wake, POLL_INTERVAL_MS);
  const daily = setInterval(purge, DAY_MS);
  poll.unref();
  daily.unref();
  purge();
  return {
    wake,
    async stop() {
      stopping.abort();
      clearInterval(poll);
      clearInterval(daily);
      await running;
    },
  };
}
