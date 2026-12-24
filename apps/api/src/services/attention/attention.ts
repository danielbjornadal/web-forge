import {
  and,
  bookings,
  count,
  desc,
  domains,
  eq,
  formSubmissions,
  gt,
  heartbeats,
  isNotNull,
  isNull,
  lt,
  min,
  ne,
  or,
  outgoingEmails,
  sites,
  sql,
} from "@forge/db";
import { requireScope } from "../../auth/authorize";
import type { Principal } from "../../auth/principal";
import { AppError } from "../../errors";
import type { DbOrTx } from "../db";
import type { ServiceDeps } from "../deps";

/** What is wrong with the sites as a whole, for whoever runs them. */

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** A domain is reported once a second check has failed too. */
const UNREACHABLE_AFTER_MS = 15 * MINUTE_MS;
/** How long an e-mail that was given up is reported. */
const FAILED_MAIL_DAYS = 7;
/** An e-mail that nobody has tried to send for this long is stuck. */
const STUCK_MAIL_MS = 15 * MINUTE_MS;
/** A request is reported after a day, or after two hours when the booking is within a day. */
const REQUEST_WAIT_MS = 24 * HOUR_MS;
const SOON_REQUEST_WAIT_MS = 2 * HOUR_MS;

type SiteRef = { id: string; name: string };

export type AttentionItem =
  | {
      /** Search engines are kept out of a site that has a domain of its own. */
      kind: "hidden";
      site: SiteRef;
      hostname: string;
    }
  | {
      kind: "unreachable";
      site: SiteRef;
      hostname: string;
      /** `no_answer`, `other_site` or `http_<status>`. */
      reason: string;
      since: string;
    }
  | {
      kind: "mail";
      /** Null for e-mail to the platform admins. */
      site: SiteRef | null;
      failed: number;
      retrying: number;
      since: string;
    }
  | { kind: "requests"; site: SiteRef; waiting: number; since: string }
  /** A job outside the API, such as a backup, that has not succeeded for too long. */
  | { kind: "job"; site: null; name: string; since: string };

/** The sites of one workspace, or one of them. */
type SitesWithin = { workspaceId: string; siteId: string | null };

/**
 * What needs attention now, in the order to deal with it. `within` leaves only what concerns
 * those sites, without the jobs and the e-mail that belong to no site.
 */
export async function listAttention(
  db: DbOrTx,
  now: Date,
  within?: SitesWithin,
): Promise<AttentionItem[]> {
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const site = { id: sites.id, name: sites.name };
  const listed = within
    ? and(
        eq(sites.workspaceId, within.workspaceId),
        within.siteId === null ? undefined : eq(sites.id, within.siteId),
      )
    : undefined;

  const jobs = within
    ? []
    : await db
        .select({ name: heartbeats.name, since: heartbeats.lastAt })
        .from(heartbeats)
        .where(
          sql`${heartbeats.lastAt} + make_interval(mins => ${heartbeats.maxAgeMinutes}) < ${now.toISOString()}::timestamptz`,
        )
        .orderBy(heartbeats.lastAt);

  const hidden = await db
    .select({ site, hostname: domains.hostname })
    .from(domains)
    .innerJoin(sites, eq(sites.id, domains.siteId))
    .where(
      and(
        listed,
        eq(domains.status, "active"),
        isNull(sites.liveAt),
        ne(sites.status, "archived"),
        isNotNull(sites.publishedSnapshotId),
      ),
    )
    .orderBy(sites.name, domains.hostname);

  const unreachable = await db
    .select({
      site,
      hostname: domains.hostname,
      reason: domains.unreachableReason,
      since: domains.unreachableSince,
    })
    .from(domains)
    .innerJoin(sites, eq(sites.id, domains.siteId))
    .where(
      and(
        listed,
        eq(domains.status, "active"),
        isNotNull(sites.liveAt),
        ne(sites.status, "archived"),
        lt(domains.unreachableSince, ago(UNREACHABLE_AFTER_MS)),
      ),
    )
    .orderBy(domains.unreachableSince);

  const failed = eq(outgoingEmails.status, "failed");
  const mail = await db
    .select({
      siteId: outgoingEmails.siteId,
      name: sites.name,
      failed: sql<number>`count(*) filter (where ${failed})`.mapWith(Number),
      retrying: sql<number>`count(*) filter (where not ${failed})`.mapWith(Number),
      since: min(outgoingEmails.createdAt),
    })
    .from(outgoingEmails)
    .leftJoin(sites, eq(sites.id, outgoingEmails.siteId))
    .leftJoin(bookings, eq(bookings.id, outgoingEmails.bookingId))
    .leftJoin(formSubmissions, eq(formSubmissions.id, outgoingEmails.submissionId))
    .where(
      and(
        listed,
        or(
          and(
            failed,
            gt(outgoingEmails.createdAt, ago(FAILED_MAIL_DAYS * 24 * HOUR_MS)),
            sql`${outgoingEmails.lastError} is distinct from 'site_not_live'`,
          ),
          and(
            eq(outgoingEmails.status, "pending"),
            or(
              isNotNull(outgoingEmails.lastError),
              lt(outgoingEmails.createdAt, ago(STUCK_MAIL_MS)),
            ),
          ),
        ),
        or(isNull(sites.id), ne(sites.status, "archived")),
        // Nobody misses the e-mail any more once the booking has started or the message is read.
        or(isNull(bookings.id), gt(bookings.startsAt, now)),
        or(isNull(formSubmissions.id), eq(formSubmissions.status, "new")),
      ),
    )
    .groupBy(outgoingEmails.siteId, sites.name)
    .orderBy(min(outgoingEmails.createdAt));

  const requests = await db
    .select({ site, waiting: count(), since: min(bookings.createdAt) })
    .from(bookings)
    .innerJoin(sites, eq(sites.id, bookings.siteId))
    .where(
      and(
        listed,
        eq(bookings.status, "requested"),
        gt(bookings.startsAt, now),
        ne(sites.status, "archived"),
        or(
          lt(bookings.createdAt, ago(REQUEST_WAIT_MS)),
          and(
            lt(bookings.startsAt, new Date(now.getTime() + REQUEST_WAIT_MS)),
            lt(bookings.createdAt, ago(SOON_REQUEST_WAIT_MS)),
          ),
        ),
      ),
    )
    .groupBy(sites.id, sites.name)
    .orderBy(min(bookings.createdAt));

  const iso = (date: Date | null) => (date ?? now).toISOString();
  return [
    ...unreachable.map((row) => ({
      kind: "unreachable" as const,
      site: row.site,
      hostname: row.hostname,
      reason: row.reason ?? "no_answer",
      since: iso(row.since),
    })),
    ...jobs.map((row) => ({
      kind: "job" as const,
      site: null,
      name: row.name,
      since: iso(row.since),
    })),
    ...hidden.map((row) => ({ kind: "hidden" as const, ...row })),
    ...mail.map((row) => ({
      kind: "mail" as const,
      site: row.siteId ? { id: row.siteId, name: row.name ?? "" } : null,
      failed: row.failed,
      retrying: row.retrying,
      since: iso(row.since),
    })),
    ...requests.map((row) => ({
      kind: "requests" as const,
      site: row.site,
      waiting: row.waiting,
      since: iso(row.since),
    })),
  ];
}

/**
 * `listAttention` for a platform admin signed in to the Studio, or for a key with
 * `workspace:admin`, which sees the sites it reaches.
 */
export async function getAttention(
  deps: Pick<ServiceDeps, "db" | "clock">,
  principal: Principal,
): Promise<{ items: AttentionItem[] }> {
  requireScope(principal, "workspace:admin");
  if (principal.kind === "user" && !principal.isPlatformAdmin)
    throw new AppError("forbidden", "Only a platform admin sees every site", {
      reason: "platform_admin_only",
    });
  const within = principal.kind === "api_key" ? principal : undefined;
  return { items: await listAttention(deps.db, deps.clock.now(), within) };
}

/**
 * Whether e-mail leaves the forge: false when one has waited for half an hour, not because it
 * is refused itself, and none has gone out since it was last tried.
 */
export async function mailWorks(db: DbOrTx, now: Date): Promise<boolean> {
  const since = new Date(now.getTime() - 30 * MINUTE_MS);
  const [stuck] = await db
    .select({ triedAt: outgoingEmails.updatedAt })
    .from(outgoingEmails)
    .where(
      and(
        eq(outgoingEmails.status, "pending"),
        lt(outgoingEmails.createdAt, since),
        sql`coalesce(${outgoingEmails.lastError}, '') !~ ' (RCPT|DATA)$'`,
      ),
    )
    .orderBy(desc(outgoingEmails.updatedAt))
    .limit(1);
  if (!stuck) return true;
  const [sent] = await db
    .select({ id: outgoingEmails.id })
    .from(outgoingEmails)
    .where(and(eq(outgoingEmails.status, "sent"), gt(outgoingEmails.sentAt, stuck.triedAt)))
    .limit(1);
  return sent !== undefined;
}
