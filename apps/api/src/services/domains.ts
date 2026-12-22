import { Resolver } from "node:dns/promises";
import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import {
  and,
  asc,
  count,
  type Domain,
  domains,
  eq,
  inArray,
  isLive,
  ne,
  newVerificationToken,
  or,
  previewHostLabel,
  type Site,
  sites,
  sql,
} from "@forge/db";
import { z } from "zod";
import { authorizeSite } from "../auth/authorize";
import type { Actor, Principal } from "../auth/principal";
import { AppError } from "../errors";
import { recordAudit } from "./audit";
import { type DbOrTx, isUuid, pgErrorCode, UNIQUE_VIOLATION } from "./db";
import type { ServiceDeps } from "./deps";

/**
 * A site's own hostnames, in two kinds. A `custom` domain is any hostname outside the sites
 * domain: it is `pending` until `_forge-verify.<hostname>` holds the domain's ownership
 * token in DNS, then `active`. Whoever holds the hostname's DNS creates that record and
 * the routing record, with their own DNS tooling; the forge only looks the ownership record
 * up. Several sites may wait for one hostname, each with its own token, and the first whose
 * record is found gets it. An `external` domain is the sites domain or a name under it, which only a platform
 * admin adds and which is `active` at once. The renderer serves the site on every active
 * domain. One active domain per site may be primary: the renderer redirects the site's
 * other hostnames to it.
 */

export const MAX_CUSTOM_DOMAINS = 10;

/** The kinds of a site's own hostnames, which count towards `MAX_CUSTOM_DOMAINS`. */
const ownKinds: Domain["kind"][] = ["custom", "external"];

/** A pending domain whose ownership record was never found fails with `ownership_not_verified` after this long. */
const UNVERIFIED_LIMIT_MS = 72 * 3_600_000;

const OWNERSHIP_LABEL = "_forge-verify";
const DNS_TIMEOUT_MS = 3000;

export type DomainStatus = Domain["status"];

export type DomainRecord = {
  type: "CNAME" | "TXT";
  name: string;
  value: string;
  /** `routing` sends traffic to the forge; `ownership` proves the domain is the site's. */
  purpose: "routing" | "ownership";
};

/** What `domains.verification` holds for a custom domain. */
type Verification = {
  records: DomainRecord[];
  /** The value of the domain's ownership record is `forge-verify=<token>`. */
  token?: string;
  ownershipVerified?: boolean;
  /** When the ownership record was first found. */
  ownershipVerifiedAt?: string;
  failureReason?: string;
  checkedAt?: string;
  /** Since when the domain has waited for its ownership record; the limit counts from here. */
  pendingSince?: string;
};

export type DomainView = {
  id: string;
  hostname: string;
  kind: Domain["kind"];
  status: DomainStatus;
  isPrimary: boolean;
  records: DomainRecord[];
  /** Whether the ownership record was found at the last check. */
  ownershipVerified: boolean;
  createdAt: string;
  checkedAt?: string;
  /** Why a domain failed: `ownership_not_verified`, `hostname_taken` or `site_archived`. */
  failureReason?: string;
  /** Whether the site is live; search engines are kept out of a site that is not, on every domain. */
  siteLive: boolean;
};

function verificationOf(row: Domain): Verification {
  const v = (row.verification ?? {}) as Partial<Verification>;
  return { ...v, records: Array.isArray(v.records) ? v.records : [] };
}

export function domainView(row: Domain, site: Pick<Site, "status" | "liveAt">): DomainView {
  const v = verificationOf(row);
  return {
    id: row.id,
    hostname: row.hostname,
    kind: row.kind,
    status: row.status,
    isPrimary: row.isPrimary,
    records: v.records,
    ownershipVerified: v.ownershipVerified === true,
    createdAt: row.createdAt.toISOString(),
    ...(v.checkedAt && { checkedAt: v.checkedAt }),
    ...(row.status === "failed" && v.failureReason && { failureReason: v.failureReason }),
    siteLive: isLive(site),
  };
}

const invalid = (reason: string, message: string) =>
  new AppError("invalid_hostname", message, { reason });

const labelPattern = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

const isUnder = (hostname: string, domain: string) =>
  hostname === domain || hostname.endsWith(`.${domain}`);

/**
 * The hostname in the form `domains` stores it: lowercase, punycode, without a trailing
 * dot. Refuses IP addresses, single labels, wildcards and names equal to or under a
 * reserved domain.
 */
export function normalizeHostname(input: string, reservedDomains: readonly string[]): string {
  const raw = input.trim().toLowerCase().replace(/\.$/, "");
  if (raw.includes("*")) throw invalid("wildcard", "Wildcard hostnames are not supported");
  if (isIP(raw) || isIP(raw.replace(/^\[(.*)\]$/, "$1")))
    throw invalid("ip_address", "Use a hostname, not an IP address");
  const hostname = domainToASCII(raw);
  if (hostname === "" || hostname.length > 253)
    throw invalid("malformed", "The hostname is not valid");
  if (isIP(hostname)) throw invalid("ip_address", "Use a hostname, not an IP address");
  const labels = hostname.split(".");
  if (labels.length < 2)
    throw invalid("single_label", "Use a full hostname, such as www.example.no");
  if (!labels.every((label) => labelPattern.test(label)) || !/[a-z]/.test(labels.at(-1) ?? ""))
    throw invalid("malformed", "The hostname is not valid");
  if (reservedDomains.some((domain) => isUnder(hostname, domain)))
    throw invalid("reserved", "The hostname belongs to Web Forge itself");
  return hostname;
}

/** The TXT records of a hostname through the system's DNS resolver, each lookup limited to a few seconds. */
export function dnsTxtResolver(
  timeoutMs = DNS_TIMEOUT_MS,
): (hostname: string) => Promise<string[][]> {
  return (hostname) => new Resolver({ timeout: timeoutMs, tries: 2 }).resolveTxt(hostname);
}

const ownershipName = (hostname: string) => `${OWNERSHIP_LABEL}.${hostname}`;
const ownershipValue = (token: string) => `forge-verify=${token}`;

/** The records whoever holds the hostname's DNS creates: the routing record when the forge names its target, and the ownership record. */
function recordsFor(dnsTarget: string | null, hostname: string, token: string): DomainRecord[] {
  return [
    ...(dnsTarget
      ? [{ type: "CNAME", name: hostname, value: dnsTarget, purpose: "routing" } as const]
      : []),
    {
      type: "TXT",
      name: ownershipName(hostname),
      value: ownershipValue(token),
      purpose: "ownership",
    },
  ];
}

/** Whether `_forge-verify.<hostname>` holds a TXT record of exactly `forge-verify=<token>`. */
async function ownershipProven(
  deps: Pick<ServiceDeps, "domains" | "logger">,
  hostname: string,
  token: string,
): Promise<boolean> {
  try {
    const records = await deps.domains.resolveTxt(ownershipName(hostname));
    return records.some((chunks) => chunks.join("") === ownershipValue(token));
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code !== "ENODATA" && code !== "ENOTFOUND")
      deps.logger.warn({ err, hostname }, "Looking up a domain's ownership record failed");
    return false;
  }
}

const domainNotFound = () => new AppError("not_found", "Domain not found");

const hostnameTaken = () =>
  new AppError("conflict", "The hostname is already in use", { reason: "hostname_taken" });

async function siteDomain(db: DbOrTx, siteId: string, domainId: string, lock = false) {
  if (!isUuid(domainId)) throw domainNotFound();
  const query = db
    .select()
    .from(domains)
    .where(and(eq(domains.id, domainId), eq(domains.siteId, siteId)))
    .limit(1);
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw domainNotFound();
  return row;
}

/** Serialises changes to one key (a site's domains) until the transaction ends. */
const lockKey = (tx: DbOrTx, key: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);

const lockHostname = (tx: DbOrTx, hostname: string) => lockKey(tx, `forge:hostname:${hostname}`);

const isPlatformAdmin = (principal: Principal) =>
  principal.kind === "user" && principal.isPlatformAdmin;

/** The site's domains. */
export async function listDomains(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
): Promise<{ domains: DomainView[] }> {
  const site = await authorizeSite(deps.db, principal, siteId, "read");
  const rows = await deps.db
    .select()
    .from(domains)
    .where(eq(domains.siteId, site.id))
    .orderBy(asc(domains.createdAt), asc(domains.id));
  return { domains: rows.map((row) => domainView(row, site)) };
}

/**
 * The state a pending custom domain moves to after a check: `active` once its ownership
 * record holds its token, `failed` as `ownership_not_verified` when it was not found
 * within 72 hours, pending otherwise.
 */
async function nextState(
  deps: Pick<ServiceDeps, "domains" | "clock" | "logger">,
  row: Domain,
): Promise<{ status: DomainStatus; verification: Verification }> {
  const now = deps.clock.now();
  const previous = verificationOf(row);
  const token = previous.token ?? newVerificationToken();
  const verified = await ownershipProven(deps, row.hostname, token);
  const pendingSince = previous.pendingSince ?? row.createdAt.toISOString();
  const verification: Verification = {
    ...previous,
    records: recordsFor(deps.domains.dnsTarget, row.hostname, token),
    token,
    ownershipVerified: verified,
    checkedAt: now.toISOString(),
  };
  if (verified)
    return {
      status: "active",
      verification: {
        ...verification,
        ownershipVerifiedAt: previous.ownershipVerifiedAt ?? now.toISOString(),
      },
    };
  if (now.getTime() - Date.parse(pendingSince) > UNVERIFIED_LIMIT_MS)
    return {
      status: "failed",
      verification: { ...verification, failureReason: "ownership_not_verified" },
    };
  return { status: "pending", verification: { ...verification, pendingSince } };
}

async function workspaceOf(tx: DbOrTx, siteId: string): Promise<string | null> {
  const [site] = await tx
    .select({ workspaceId: sites.workspaceId })
    .from(sites)
    .where(eq(sites.id, siteId))
    .limit(1);
  return site?.workspaceId ?? null;
}

const ownershipActor: Actor = { kind: "system", name: "domain-ownership" };

/** Fails the domains of other sites that wait for the hostname `winner` has proven. */
async function failRivals(tx: DbOrTx, winner: Domain): Promise<void> {
  const failureReason = "hostname_taken";
  const rivals = await tx
    .select()
    .from(domains)
    .where(
      and(
        eq(domains.hostname, winner.hostname),
        eq(domains.status, "pending"),
        ne(domains.id, winner.id),
      ),
    );
  for (const rival of rivals) {
    await tx
      .update(domains)
      .set({ status: "failed", verification: { ...verificationOf(rival), failureReason } })
      .where(eq(domains.id, rival.id));
    await recordAudit(tx, {
      actor: ownershipActor,
      workspaceId: await workspaceOf(tx, rival.siteId),
      siteId: rival.siteId,
      action: "domain.status",
      details: {
        domainId: rival.id,
        hostname: rival.hostname,
        from: rival.status,
        to: "failed",
        failureReason,
      },
    });
  }
}

/**
 * Checks a pending custom domain's ownership record and stores the result, auditing a change
 * of status. A domain that changed while DNS answered is returned as it is now.
 */
async function checkDomain(
  deps: Pick<ServiceDeps, "db" | "domains" | "clock" | "logger">,
  actor: Actor,
  row: Domain,
): Promise<Domain> {
  const { status, verification } = await nextState(deps, row);
  return deps.db.transaction(async (tx) => {
    await lockHostname(tx, row.hostname);
    const [updated] = await tx
      .update(domains)
      .set({ status, verification })
      .where(and(eq(domains.id, row.id), eq(domains.status, "pending")))
      .returning();
    if (!updated) return siteDomain(tx, row.siteId, row.id);
    if (updated.status === "active") await failRivals(tx, updated);
    if (updated.status !== row.status)
      await recordAudit(tx, {
        actor,
        workspaceId: await workspaceOf(tx, row.siteId),
        siteId: row.siteId,
        action: "domain.status",
        details: {
          domainId: row.id,
          hostname: row.hostname,
          from: row.status,
          to: updated.status,
          ...(updated.status === "failed" &&
            verification.failureReason && { failureReason: verification.failureReason }),
        },
      });
    return updated;
  });
}

export const addDomainInputSchema = z.strictObject({ hostname: z.string().min(1).max(300) });

export type AddDomainInput = z.input<typeof addDomainInputSchema>;

type AuthorizedSite = Awaited<ReturnType<typeof authorizeSite>>;

/**
 * Adds a domain to a claimed site; a platform admin, and an API key with `workspace:admin`
 * (which `manage_members` requires of a key), add one to any site of theirs. The sites
 * domain or a name under it becomes an `external` domain, any other a pending `custom` one:
 * the answer lists the DNS records to create, the domain's ownership record among them.
 */
export async function addDomain(
  deps: Pick<ServiceDeps, "db" | "domains" | "sites" | "clock" | "logger" | "limits">,
  principal: Principal,
  siteId: string,
  input: AddDomainInput,
): Promise<DomainView> {
  const data = addDomainInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  deps.limits?.take(principal, "domain");
  if (site.status !== "claimed" && !isPlatformAdmin(principal) && principal.kind !== "api_key")
    throw new AppError("forbidden", "Custom domains can be added once the site is claimed", {
      reason: "site_not_claimed",
    });
  const hostname = normalizeHostname(data.hostname, deps.domains.reservedDomains);
  if (isUnder(hostname, deps.sites.domain))
    return addExternalDomain(deps, principal, site, hostname);

  const token = newVerificationToken();
  const row = await reserveDomain(deps, principal, site, hostname, "custom", {
    records: recordsFor(deps.domains.dnsTarget, hostname, token),
    token,
    pendingSince: deps.clock.now().toISOString(),
  });
  return domainView(row, site);
}

/**
 * Stores the hostname for the site as a domain of `kind`, pending or with `active` active
 * at once, audited as `domain.add`. An active domain of any site refuses the hostname;
 * other sites waiting for it do not. The site's own domain of that name is replaced once it
 * failed as `ownership_not_verified` or `hostname_taken`, and refuses it before.
 */
async function reserveDomain(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  site: AuthorizedSite,
  hostname: string,
  kind: "custom" | "external",
  verification: Verification,
  options: { active?: boolean } = {},
): Promise<Domain> {
  try {
    return await deps.db.transaction(async (tx) => {
      await lockKey(tx, `forge:site-domains:${site.id}`);
      await lockHostname(tx, hostname);
      const holders = await tx.select().from(domains).where(eq(domains.hostname, hostname));
      if (holders.some((holder) => holder.status === "active")) throw hostnameTaken();
      const own = holders.find((holder) => holder.siteId === site.id);
      if (own) {
        const reason = own.status === "failed" ? verificationOf(own).failureReason : undefined;
        if (reason !== "ownership_not_verified" && reason !== "hostname_taken")
          throw hostnameTaken();
        await tx.delete(domains).where(eq(domains.id, own.id));
        await recordAudit(tx, {
          actor: principal,
          workspaceId: site.workspaceId,
          siteId: site.id,
          action: "domain.remove",
          details: { domainId: own.id, hostname, reason },
        });
      }
      const [existing] = await tx
        .select({ n: count() })
        .from(domains)
        .where(and(eq(domains.siteId, site.id), inArray(domains.kind, ownKinds)));
      if ((existing?.n ?? 0) >= MAX_CUSTOM_DOMAINS)
        throw new AppError("conflict", `A site can have at most ${MAX_CUSTOM_DOMAINS} domains`, {
          reason: "domain_limit",
          max: MAX_CUSTOM_DOMAINS,
        });
      const status = options.active ? "active" : "pending";
      const [row] = await tx
        .insert(domains)
        .values({ siteId: site.id, hostname, kind, status, verification })
        .returning();
      if (!row) throw new Error("Insert returned no row");
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId: site.id,
        action: "domain.add",
        details: { domainId: row.id, hostname, status, kind },
      });
      return row;
    });
  } catch (error) {
    if (pgErrorCode(error) === UNIQUE_VIOLATION) throw hostnameTaken();
    throw error;
  }
}

/**
 * Whether `label`, a first label under the sites domain, is another site's address: its
 * slug, which it answers on when live, or its `<slug>-<preview token>`. The renderer
 * resolves a domain before a slug, so a domain there would hide that site.
 */
async function isOtherSiteAddress(db: DbOrTx, siteId: string, label: string): Promise<boolean> {
  const cut = label.lastIndexOf("-");
  const rows = await db
    .select({ id: sites.id, slug: sites.slug, previewToken: sites.previewToken })
    .from(sites)
    .where(
      cut > 0
        ? or(eq(sites.slug, label), eq(sites.slug, label.slice(0, cut)))
        : eq(sites.slug, label),
    );
  return rows.some(
    (row) => row.id !== siteId && (row.slug === label || previewHostLabel(row) === label),
  );
}

/**
 * Adds the sites domain or a name under it, for a platform admin only: the names of the
 * sites domain are the forge's own. The forge stores the domain as active; the operator
 * brings the hostname to the renderer, which a first-level name reaches like every site's
 * `<slug>.<sites domain>`.
 */
async function addExternalDomain(
  deps: Pick<ServiceDeps, "db" | "sites">,
  principal: Principal,
  site: AuthorizedSite,
  hostname: string,
): Promise<DomainView> {
  if (!isPlatformAdmin(principal))
    throw invalid("reserved", "The hostname belongs to Web Forge itself");
  const label = hostname.slice(0, -`.${deps.sites.domain}`.length);
  if (
    hostname !== deps.sites.domain &&
    !label.includes(".") &&
    (await isOtherSiteAddress(deps.db, site.id, label))
  )
    throw hostnameTaken();
  const row = await reserveDomain(
    deps,
    principal,
    site,
    hostname,
    "external",
    { records: [] },
    { active: true },
  );
  return domainView(row, site);
}

/**
 * Looks a pending custom domain's ownership record up now; it becomes active when it is
 * found. Any other domain is returned as it is: a failed one is removed and added again.
 */
export async function refreshDomain(
  deps: Pick<ServiceDeps, "db" | "domains" | "clock" | "logger" | "limits">,
  principal: Principal,
  siteId: string,
  domainId: string,
): Promise<DomainView> {
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  deps.limits?.take(principal, "domain");
  const row = await siteDomain(deps.db, site.id, domainId);
  if (row.kind !== "custom" || row.status !== "pending") return domainView(row, site);
  return domainView(await checkDomain(deps, principal, row), site);
}

/** Makes an active domain of either kind the site's primary one; the site's former primary stops being it. */
export async function setPrimaryDomain(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  domainId: string,
): Promise<DomainView> {
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  return deps.db.transaction(async (tx) => {
    await lockKey(tx, `forge:site-domains:${site.id}`);
    const row = await siteDomain(tx, site.id, domainId, true);
    if (row.kind === "preview" || row.status !== "active")
      throw new AppError("conflict", "Only an active domain can be primary", {
        reason: "domain_not_active",
      });
    if (row.isPrimary) return domainView(row, site);
    const previous = await tx
      .update(domains)
      .set({ isPrimary: false })
      .where(and(eq(domains.siteId, site.id), eq(domains.isPrimary, true), ne(domains.id, row.id)))
      .returning({ id: domains.id });
    const [updated] = await tx
      .update(domains)
      .set({ isPrimary: true })
      .where(eq(domains.id, row.id))
      .returning();
    if (!updated) throw domainNotFound();
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "domain.set_primary",
      details: { domainId: row.id, hostname: row.hostname, previousId: previous[0]?.id ?? null },
    });
    return domainView(updated, site);
  });
}

/** The domain stops being primary; the site then has none. */
export async function unsetPrimaryDomain(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  domainId: string,
): Promise<DomainView> {
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  return deps.db.transaction(async (tx) => {
    const row = await siteDomain(tx, site.id, domainId, true);
    if (!row.isPrimary) return domainView(row, site);
    const [updated] = await tx
      .update(domains)
      .set({ isPrimary: false })
      .where(eq(domains.id, row.id))
      .returning();
    if (!updated) throw domainNotFound();
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "domain.unset_primary",
      details: { domainId: row.id, hostname: row.hostname },
    });
    return domainView(updated, site);
  });
}

/** Removes the domain, archived sites included. Its DNS records stay with whoever holds them. */
export async function removeDomain(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  domainId: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members", {
    allowArchived: true,
  });
  const row = await siteDomain(deps.db, site.id, domainId);
  await deps.db.transaction(async (tx) => {
    const removed = await tx
      .delete(domains)
      .where(eq(domains.id, row.id))
      .returning({ id: domains.id });
    if (removed.length === 0) throw domainNotFound();
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId: site.id,
      action: "domain.remove",
      details: { domainId: row.id, hostname: row.hostname, wasPrimary: row.isPrimary },
    });
  });
}

/**
 * For an archived site: marks its own domains `failed` with `site_archived`, so the
 * renderer stops serving them. Running it again changes only what is not marked yet.
 */
export async function releaseSiteDomains(
  deps: Pick<ServiceDeps, "db">,
  actor: Actor,
  siteId: string,
): Promise<void> {
  const rows = await deps.db
    .select()
    .from(domains)
    .where(and(eq(domains.siteId, siteId), inArray(domains.kind, ownKinds)));
  for (const row of rows) {
    if (row.status === "failed" && verificationOf(row).failureReason === "site_archived") continue;
    await deps.db.transaction(async (tx) => {
      await tx
        .update(domains)
        .set({
          status: "failed",
          isPrimary: false,
          verification: { ...verificationOf(row), failureReason: "site_archived" },
        })
        .where(eq(domains.id, row.id));
      await recordAudit(tx, {
        actor,
        workspaceId: await workspaceOf(tx, siteId),
        siteId,
        action: "domain.status",
        details: {
          domainId: row.id,
          hostname: row.hostname,
          from: row.status,
          to: "failed",
          failureReason: "site_archived",
        },
      });
    });
  }
}

const pollerActor: Actor = { kind: "system", name: "domain-poller" };

export type RefreshSummary = { checked: number; active: number; failed: number; pending: number };

/**
 * Looks up the ownership record of every pending custom domain of a site that is not
 * archived, and marks the domains of archived sites that are not marked yet.
 */
export async function refreshDomains(
  deps: Pick<ServiceDeps, "db" | "domains" | "clock" | "logger">,
  options: { actor?: Actor } = {},
): Promise<RefreshSummary> {
  const actor = options.actor ?? pollerActor;
  const archived = await deps.db
    .selectDistinct({ siteId: domains.siteId })
    .from(domains)
    .innerJoin(sites, eq(sites.id, domains.siteId))
    .where(
      and(
        eq(sites.status, "archived"),
        inArray(domains.kind, ownKinds),
        sql`not (${domains.status} = 'failed' and ${domains.verification}->>'failureReason' = 'site_archived')`,
      ),
    );
  for (const { siteId } of archived)
    await releaseSiteDomains(deps, actor, siteId).catch((err: unknown) =>
      deps.logger.warn({ err, siteId }, "Releasing an archived site's domains failed"),
    );

  const rows = (
    await deps.db
      .select({ domain: domains })
      .from(domains)
      .innerJoin(sites, eq(sites.id, domains.siteId))
      .where(
        and(
          eq(domains.kind, "custom"),
          eq(domains.status, "pending"),
          ne(sites.status, "archived"),
        ),
      )
      .orderBy(asc(domains.createdAt))
  ).map((r) => r.domain);
  const summary: RefreshSummary = { checked: 0, active: 0, failed: 0, pending: 0 };
  for (const row of rows) {
    try {
      const updated = await checkDomain(deps, actor, row);
      summary.checked++;
      summary[updated.status]++;
    } catch (err) {
      deps.logger.warn({ err, domainId: row.id }, "Checking a domain failed");
    }
  }
  return summary;
}

const POLL_LOCK = "forge:domain-poller";

/**
 * `refreshDomains` while holding a session-level advisory lock on a connection of its
 * own, so of several API processes and the CLI one runs at a time. Null when another
 * holds the lock.
 */
export async function refreshDomainsExclusively(
  deps: Pick<ServiceDeps, "db" | "domains" | "clock" | "logger">,
  options: { actor?: Actor } = {},
): Promise<RefreshSummary | null> {
  const connection = await deps.db.$client.reserve();
  try {
    const [row] = await connection<{ locked: boolean }[]>`
      select pg_try_advisory_lock(hashtext(${POLL_LOCK})) as locked`;
    if (!row?.locked) return null;
    try {
      return await refreshDomains(deps, options);
    } finally {
      await connection`select pg_advisory_unlock(hashtext(${POLL_LOCK}))`;
    }
  } finally {
    connection.release();
  }
}

/** Runs `refreshDomainsExclusively` every `intervalMs` in this process. Returns a stop function. */
export function startDomainPoller(
  deps: Pick<ServiceDeps, "db" | "domains" | "clock" | "logger">,
  intervalMs = 60_000,
): () => Promise<void> {
  let running: Promise<void> | null = null;
  const tick = () => {
    if (running) return;
    running = refreshDomainsExclusively(deps)
      .then((summary) => {
        if (summary && summary.checked > 0) deps.logger.info(summary, "Checked custom domains");
      })
      .catch((err: unknown) => deps.logger.warn({ err }, "The custom domain poll failed"))
      .finally(() => {
        running = null;
      });
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
