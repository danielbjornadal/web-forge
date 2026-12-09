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
  isNotNull,
  isNull,
  lt,
  ne,
  newVerificationToken,
  or,
  previewHostLabel,
  sites,
  sql,
} from "@forge/db";
import { z } from "zod";
import { authorizeSite } from "../auth/authorize";
import type { Actor, Principal } from "../auth/principal";
import { AppError } from "../errors";
import { recordAudit } from "./audit";
import type { CustomHostname, CustomHostnames } from "./cloudflare";
import {
  type DnsRecord,
  type ManagedDns,
  type ManagedZone,
  pointsAtTarget,
} from "./cloudflare-dns";
import { type DbOrTx, isUuid, pgErrorCode, UNIQUE_VIOLATION } from "./db";
import type { ServiceDeps } from "./deps";

/**
 * A site's own hostnames, in one of three kinds. A `custom` domain is a customer's hostname,
 * a custom hostname of the forge's Cloudflare for SaaS zone: it is `pending` until
 * Cloudflare has validated the hostname and issued its certificate and the customer has
 * published the domain's ownership token in DNS, then `active`. A `zone` domain lies in a
 * Cloudflare zone of the forge's own account: the forge points its DNS record at the
 * forge's origin and the domain is `active` at once. An `external` domain is the sites
 * domain or a name under it, which only a platform admin adds: the forge stores it as
 * `active` at once and calls no provider, since its DNS and certificate are the
 * operator's. The renderer serves the site on every active domain. One active domain per
 * site may be primary: the renderer redirects the site's other hostnames to it.
 */

export const MAX_CUSTOM_DOMAINS = 10;

/** The kinds of a site's own hostnames, which count towards `MAX_CUSTOM_DOMAINS`. */
const ownKinds: Domain["kind"][] = ["custom", "zone", "external"];

/** A pending domain is checked on every poll for this long, then hourly. */
const FRESH_MS = 7 * 86_400_000;
const STALE_CHECK_MS = 3_600_000;
/** An active domain is checked once a day. */
const ACTIVE_CHECK_MS = 86_400_000;
/** A domain pending for longer than this fails with `timed_out`. */
const PENDING_LIMIT_MS = 14 * 86_400_000;
/**
 * A pending domain whose ownership record was never found fails with
 * `ownership_not_verified` after this long, and its hostname is free for another site.
 */
const UNVERIFIED_LIMIT_MS = 72 * 3_600_000;
/** A reserved row that never got its custom hostname (the API stopped while adding it) is removed after this long. */
const RESERVATION_MS = 10 * 60_000;

const OWNERSHIP_LABEL = "_forge-verify";
const DNS_TIMEOUT_MS = 3000;

export type DomainStatus = Domain["status"];

export type DomainRecord = {
  type: "CNAME" | "TXT";
  name: string;
  value: string;
  /** `routing` sends traffic to the forge; `ownership` proves the domain is the site's; `certificate` validates ahead of the CNAME. */
  purpose: "routing" | "ownership" | "certificate";
};

/** What `domains.verification` holds for a custom domain. */
type Verification = {
  records: DomainRecord[];
  /** The value of the domain's ownership record is `forge-verify=<token>`. */
  token?: string;
  ownershipVerified?: boolean;
  /** When the ownership record was first found. */
  ownershipVerifiedAt?: string;
  /** Cloudflare's own hostname and certificate statuses. */
  hostnameStatus?: string;
  certificateStatus?: string;
  /** What Cloudflare reported as the reason validation has not succeeded. */
  errors?: string[];
  failureReason?: string;
  checkedAt?: string;
  /** Since when the domain has waited for validation; the pending limit counts from here. */
  pendingSince?: string;
  /** A `zone` domain's zone; `cloudflareId` is the id of its DNS record. */
  zoneId?: string;
  zone?: string;
  /** The record pointed at the origin before the forge took the domain, so removing the domain keeps it. */
  adopted?: boolean;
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
  /** Why a domain failed: `moved`, `blocked`, `deleted`, `certificate_<status>`, `ownership_not_verified`, `timed_out` or `site_archived`. */
  failureReason?: string;
  /** Cloudflare's messages while validation has not succeeded. */
  errors?: string[];
};

function verificationOf(row: Domain): Verification {
  const v = (row.verification ?? {}) as Partial<Verification>;
  return { ...v, records: Array.isArray(v.records) ? v.records : [] };
}

export function domainView(row: Domain): DomainView {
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
    ...(row.status !== "active" && v.errors?.length && { errors: v.errors }),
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

const ownershipRecord = (hostname: string, token: string): DomainRecord => ({
  type: "TXT",
  name: ownershipName(hostname),
  value: ownershipValue(token),
  purpose: "ownership",
});

const routingRecord = (hostname: string, cnameTarget: string): DomainRecord => ({
  type: "CNAME",
  name: hostname,
  value: cnameTarget,
  purpose: "routing",
});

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

const activeHostname = new Set(["active", "active_redeploying"]);
const failedHostname = new Set(["moved", "deleted", "blocked", "pending_deletion"]);
const failedCertificate = (status: string) =>
  status.endsWith("_timed_out") ||
  ["expired", "deleted", "inactive", "deactivating", "pending_deletion"].includes(status);

/**
 * The forge's status of a custom hostname from what Cloudflare reports and whether the
 * ownership record was found, with the records the customer must create.
 */
export function cloudflareState(
  hostname: CustomHostname,
  cnameTarget: string,
  ownership: { token: string; verified: boolean },
): { status: DomainStatus; verification: Verification } {
  const hostnameStatus = hostname.status;
  const certificateStatus = hostname.ssl?.status ?? "initializing";
  const errors = [
    ...(hostname.verification_errors ?? []),
    ...(hostname.ssl?.validation_errors ?? []).map((e) => e.message ?? ""),
  ].filter((message) => message !== "");

  let status: DomainStatus = "pending";
  let failureReason: string | undefined;
  if (failedHostname.has(hostnameStatus)) {
    status = "failed";
    failureReason = hostnameStatus === "pending_deletion" ? "deleted" : hostnameStatus;
  } else if (failedCertificate(certificateStatus)) {
    status = "failed";
    failureReason = `certificate_${certificateStatus}`;
  } else if (
    activeHostname.has(hostnameStatus) &&
    certificateStatus === "active" &&
    ownership.verified
  ) {
    status = "active";
  }

  const records: DomainRecord[] = [routingRecord(hostname.hostname, cnameTarget)];
  if (status !== "active") {
    records.push(ownershipRecord(hostname.hostname, ownership.token));
    if (certificateStatus !== "active")
      for (const record of hostname.ssl?.validation_records ?? [])
        if (record.txt_name && record.txt_value)
          records.push({
            type: "TXT",
            name: record.txt_name,
            value: record.txt_value,
            purpose: "certificate",
          });
  }
  return {
    status,
    verification: {
      records,
      token: ownership.token,
      ownershipVerified: ownership.verified,
      hostnameStatus,
      certificateStatus,
      ...(errors.length > 0 && { errors }),
      ...(failureReason && { failureReason }),
    },
  };
}

const notConfigured = () =>
  new AppError("domains_not_configured", "Custom domains are not set up on this server");

function requireCloudflare(deps: Pick<ServiceDeps, "domains">): CustomHostnames {
  const cloudflare = deps.domains.cloudflare;
  if (!cloudflare) throw notConfigured();
  return cloudflare;
}

function requireManagedDns(deps: Pick<ServiceDeps, "domains">): ManagedDns {
  const managedDns = deps.domains.managedDns;
  if (!managedDns) throw notConfigured();
  return managedDns;
}

/** The Cloudflare client that holds the domain's remote part: managed DNS for a `zone` domain, Cloudflare for SaaS for a `custom` one, none otherwise. */
const providerOf = (deps: Pick<ServiceDeps, "domains">, row: Domain) =>
  row.kind === "zone"
    ? deps.domains.managedDns
    : row.kind === "custom"
      ? deps.domains.cloudflare
      : null;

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

const isPlatformAdmin = (principal: Principal) =>
  principal.kind === "user" && principal.isPlatformAdmin;

/** A `zone` domain writes DNS in the forge's own zones, so only a platform admin adds or removes one. */
function requireZoneAdmin(principal: Principal): void {
  if (!isPlatformAdmin(principal))
    throw new AppError(
      "forbidden",
      "Only a platform admin can change a hostname of the forge's zones",
      {
        reason: "managed_zone_admin_only",
      },
    );
}

/**
 * The site's domains. `configured` says whether the caller can add one: Cloudflare for
 * SaaS is set up, or the caller is a platform admin, who can always add a name of the
 * sites domain.
 */
export async function listDomains(
  deps: Pick<ServiceDeps, "db" | "domains">,
  principal: Principal,
  siteId: string,
): Promise<{ domains: DomainView[]; configured: boolean }> {
  const site = await authorizeSite(deps.db, principal, siteId, "read");
  const rows = await deps.db
    .select()
    .from(domains)
    .where(eq(domains.siteId, site.id))
    .orderBy(asc(domains.createdAt), asc(domains.id));
  return {
    domains: rows.map(domainView),
    configured: deps.domains.cloudflare !== null || isPlatformAdmin(principal),
  };
}

/**
 * The state a domain moves to after a check: Cloudflare's report and the ownership
 * record. An active domain stays active unless Cloudflare reports it failed, so a
 * customer may remove the ownership record once the domain is active. A pending one
 * fails after 72 hours when its ownership record was never found, and otherwise after the
 * pending limit. A domain Cloudflare no longer has fails as `deleted`.
 */
async function nextState(
  deps: Pick<ServiceDeps, "domains" | "clock" | "logger">,
  row: Domain,
  remote: CustomHostname | null,
  cnameTarget: string,
  options: { restartPending?: boolean } = {},
): Promise<{ status: DomainStatus; verification: Verification }> {
  const now = deps.clock.now();
  const previous = verificationOf(row);
  const token = previous.token ?? newVerificationToken();
  const verified = remote ? await ownershipProven(deps, row.hostname, token) : false;
  const state = remote
    ? cloudflareState(remote, cnameTarget, { token, verified })
    : {
        status: "failed" as const,
        verification: { ...previous, token, failureReason: "deleted" },
      };
  let status = state.status;
  let failureReason = state.verification.failureReason;
  if (row.status === "active" && status === "pending") {
    status = "active";
    state.verification.records = [routingRecord(row.hostname, cnameTarget)];
    if (!verified)
      deps.logger.info(
        { domainId: row.id, hostname: row.hostname },
        "An active domain has no ownership record; it stays active",
      );
  }
  const pendingSince =
    options.restartPending || row.status !== "pending"
      ? now.toISOString()
      : (previous.pendingSince ?? row.createdAt.toISOString());
  const ownershipVerifiedAt =
    previous.ownershipVerifiedAt ?? (verified ? now.toISOString() : undefined);
  const waited = now.getTime() - Date.parse(pendingSince);
  if (status === "pending" && !ownershipVerifiedAt && waited > UNVERIFIED_LIMIT_MS) {
    status = "failed";
    failureReason = "ownership_not_verified";
  } else if (status === "pending" && waited > PENDING_LIMIT_MS) {
    status = "failed";
    failureReason = "timed_out";
  }
  return {
    status,
    verification: {
      ...state.verification,
      ...(ownershipVerifiedAt && { ownershipVerifiedAt }),
      ...(failureReason && { failureReason }),
      checkedAt: now.toISOString(),
      ...(status === "pending" && { pendingSince }),
    },
  };
}

async function workspaceOf(tx: DbOrTx, siteId: string): Promise<string | null> {
  const [site] = await tx
    .select({ workspaceId: sites.workspaceId })
    .from(sites)
    .where(eq(sites.id, siteId))
    .limit(1);
  return site?.workspaceId ?? null;
}

/**
 * Stores a check of the domain, auditing a status change. A domain failing as
 * `ownership_not_verified` loses its custom hostname at Cloudflare, so another site can
 * add the hostname.
 */
async function applyState(
  deps: Pick<ServiceDeps, "db" | "domains" | "clock" | "logger">,
  actor: Actor,
  row: Domain,
  remote: CustomHostname | null,
  cnameTarget: string,
  options: { restartPending?: boolean } = {},
): Promise<Domain> {
  const { status, verification } = await nextState(deps, row, remote, cnameTarget, options);
  let cloudflareId = row.cloudflareId;
  if (verification.failureReason === "ownership_not_verified" && cloudflareId)
    try {
      await requireCloudflare(deps).remove(cloudflareId);
      cloudflareId = null;
    } catch (err) {
      deps.logger.warn(
        { err, domainId: row.id },
        "Removing the custom hostname of an unverified domain failed",
      );
    }
  return saveState(deps, actor, row, status, verification, cloudflareId);
}

/** Stores the domain's status after a check, auditing a change of status. */
async function saveState(
  deps: Pick<ServiceDeps, "db">,
  actor: Actor,
  row: Domain,
  status: DomainStatus,
  verification: Verification,
  cloudflareId: string | null,
): Promise<Domain> {
  return deps.db.transaction(async (tx) => {
    const [updated] = await tx
      .update(domains)
      .set({ status, verification, cloudflareId })
      .where(eq(domains.id, row.id))
      .returning();
    if (!updated) throw domainNotFound();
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

/** A domain failed as `ownership_not_verified`, whose hostname another site may take. */
const releasedUnverified = and(
  eq(domains.status, "failed"),
  sql`${domains.verification}->>'failureReason' = 'ownership_not_verified'`,
);

/**
 * Deletes what the domain holds at Cloudflare: a `custom` domain's custom hostname, or the
 * DNS record the forge created for a `zone` domain. An adopted record stays.
 */
async function deleteRemote(deps: Pick<ServiceDeps, "domains">, row: Domain): Promise<void> {
  if (!row.cloudflareId) return;
  if (row.kind === "zone") {
    const v = verificationOf(row);
    if (!v.adopted && v.zoneId)
      await requireManagedDns(deps).removeRecord(v.zoneId, row.cloudflareId);
    return;
  }
  await requireCloudflare(deps).remove(row.cloudflareId);
}

/**
 * Deletes what the domain holds at Cloudflare and forgets its id; false, logged, when
 * Cloudflare is not configured for the domain's kind or the deletion fails, so a later
 * call tries again.
 */
async function releaseAtCloudflare(
  deps: Pick<ServiceDeps, "db" | "domains" | "logger">,
  row: Domain,
): Promise<boolean> {
  if (!row.cloudflareId) return true;
  if (!providerOf(deps, row)) return false;
  try {
    await deleteRemote(deps, row);
  } catch (err) {
    deps.logger.warn({ err, domainId: row.id }, "Removing a domain at Cloudflare failed");
    return false;
  }
  await deps.db
    .update(domains)
    .set({ cloudflareId: null })
    .where(and(eq(domains.id, row.id), eq(domains.cloudflareId, row.cloudflareId)));
  return true;
}

export const addDomainInputSchema = z.strictObject({ hostname: z.string().min(1).max(300) });

export type AddDomainInput = z.input<typeof addDomainInputSchema>;

type AuthorizedSite = Awaited<ReturnType<typeof authorizeSite>>;

/**
 * Adds a domain to a claimed site; a platform admin, and an API key with `workspace:admin`
 * (which `manage_members` requires of a key), add one to any site of theirs. The sites
 * domain or a name under it becomes an `external` domain, a hostname in one of the
 * forge's own zones a `zone` domain, any other a `custom` one: it is first reserved as a
 * pending row, then created at Cloudflare, and the answer lists the DNS records to
 * create, the domain's ownership record among them.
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
  if (!deps.domains.cloudflare && !deps.domains.managedDns) throw notConfigured();
  const zone = deps.domains.managedDns ? await deps.domains.managedDns.findZone(hostname) : null;
  if (zone) return addManagedDomain(deps, principal, site, hostname, zone);

  const cloudflare = requireCloudflare(deps);
  const token = newVerificationToken();
  const reserved = await reserveDomain(deps, principal, site, hostname, "custom", {
    records: [routingRecord(hostname, cloudflare.cnameTarget), ownershipRecord(hostname, token)],
    token,
    pendingSince: deps.clock.now().toISOString(),
  });

  let remote: CustomHostname;
  try {
    remote = await cloudflare.create(hostname);
  } catch (error) {
    await deps.db.delete(domains).where(eq(domains.id, reserved.id));
    throw error;
  }

  const { status, verification } = await nextState(deps, reserved, remote, cloudflare.cnameTarget);
  const saved = await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(domains)
      .set({ status, verification, cloudflareId: remote.id })
      .where(eq(domains.id, reserved.id))
      .returning();
    if (row)
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId: site.id,
        action: "domain.add",
        details: { domainId: row.id, hostname, status: row.status },
      });
    return row;
  });
  if (!saved) {
    await cloudflare
      .remove(remote.id)
      .catch((err: unknown) =>
        deps.logger.warn(
          { err, hostname },
          "Removing the custom hostname of a removed domain failed",
        ),
      );
    throw domainNotFound();
  }
  return domainView(saved);
}

/**
 * Reserves the hostname for the site as a pending row of `kind`, or with `active` adds it
 * as active at once, audited as `domain.add`. A hostname another site lost as
 * `ownership_not_verified` is taken over; any other holder refuses it.
 */
async function reserveDomain(
  deps: Pick<ServiceDeps, "db" | "domains" | "logger">,
  principal: Principal,
  site: AuthorizedSite,
  hostname: string,
  kind: "custom" | "zone" | "external",
  verification: Verification,
  options: { active?: boolean } = {},
): Promise<Domain> {
  const [unverified] = await deps.db
    .select()
    .from(domains)
    .where(and(eq(domains.hostname, hostname), releasedUnverified, isNotNull(domains.cloudflareId)))
    .limit(1);
  if (unverified && !(await releaseAtCloudflare(deps, unverified)))
    throw new AppError("cloudflare_failed", "Cloudflare could not release the hostname yet", {
      reason: "error",
    });

  try {
    return await deps.db.transaction(async (tx) => {
      await lockKey(tx, `forge:site-domains:${site.id}`);
      const [taken] = await tx
        .select()
        .from(domains)
        .where(eq(domains.hostname, hostname))
        .limit(1)
        .for("update");
      if (taken) {
        const released =
          taken.status === "failed" &&
          taken.cloudflareId === null &&
          verificationOf(taken).failureReason === "ownership_not_verified";
        if (!released) throw hostnameTaken();
        await tx.delete(domains).where(eq(domains.id, taken.id));
        await recordAudit(tx, {
          actor: principal,
          workspaceId: await workspaceOf(tx, taken.siteId),
          siteId: taken.siteId,
          action: "domain.remove",
          details: { domainId: taken.id, hostname, reason: "ownership_not_verified" },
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
      if (options.active)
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

const routingTypes = new Set(["A", "AAAA", "CNAME"]);

/**
 * The hostname's record that points at the origin: the one already there, adopted, or a
 * new one. Any other A, AAAA or CNAME record at the name refuses the hostname.
 */
async function claimRecord(
  dns: ManagedDns,
  zone: ManagedZone,
  hostname: string,
  domainId: string,
): Promise<{ record: DnsRecord; adopted: boolean }> {
  const existing = (await dns.records(zone.id, hostname)).filter((r) => routingTypes.has(r.type));
  const [only] = existing;
  if (existing.length === 1 && only && pointsAtTarget(only, dns.target))
    return { record: only, adopted: true };
  if (existing.length > 0)
    throw new AppError("conflict", "The hostname already has a DNS record that leads elsewhere", {
      reason: "dns_record_exists",
    });
  return {
    record: await dns.createRecord(zone.id, hostname, `Web Forge domain ${domainId}`),
    adopted: false,
  };
}

/**
 * Whether `label`, a first label under the sites domain, is another site's address: its
 * slug, which it answers on once claimed, or its `<slug>-<preview token>`. The renderer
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
 * sites domain are the forge's own. The forge stores the domain as active and calls no
 * provider; the operator brings the hostname to the renderer, which a first-level name
 * reaches like every site's `<slug>.<sites domain>`.
 */
async function addExternalDomain(
  deps: Pick<ServiceDeps, "db" | "domains" | "sites" | "logger">,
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
  return domainView(row);
}

/**
 * Adds a hostname of one of the forge's own zones, for a platform admin only: every
 * hostname of those zones would otherwise be open to any site's owner. Cloudflare's
 * Universal SSL covers the zone's apex and one label below it, so deeper names are
 * refused. The domain is active once its record points at the origin.
 */
async function addManagedDomain(
  deps: Pick<ServiceDeps, "db" | "domains" | "clock" | "logger">,
  principal: Principal,
  site: AuthorizedSite,
  hostname: string,
  zone: ManagedZone,
): Promise<DomainView> {
  requireZoneAdmin(principal);
  if (hostname.split(".").length - zone.name.split(".").length > 1)
    throw invalid(
      "not_covered_by_certificate",
      "Cloudflare's certificate covers the zone and one label below it only",
    );
  const dns = requireManagedDns(deps);
  const reserved = await reserveDomain(deps, principal, site, hostname, "zone", {
    records: [],
    zoneId: zone.id,
    zone: zone.name,
  });

  let claimed: { record: DnsRecord; adopted: boolean };
  try {
    claimed = await claimRecord(dns, zone, hostname, reserved.id);
  } catch (error) {
    await deps.db.delete(domains).where(eq(domains.id, reserved.id));
    throw error;
  }

  const { record, adopted } = claimed;
  const saved = await deps.db.transaction(async (tx) => {
    const [row] = await tx
      .update(domains)
      .set({
        status: "active",
        cloudflareId: record.id,
        verification: {
          records: [],
          zoneId: zone.id,
          zone: zone.name,
          adopted,
          checkedAt: deps.clock.now().toISOString(),
        } satisfies Verification,
      })
      .where(eq(domains.id, reserved.id))
      .returning();
    if (row)
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId: site.id,
        action: "domain.add",
        details: { domainId: row.id, hostname, status: row.status, kind: "zone", adopted },
      });
    return row;
  });
  if (!saved) {
    if (!adopted)
      await dns
        .removeRecord(zone.id, record.id)
        .catch((err: unknown) =>
          deps.logger.warn({ err, hostname }, "Removing the DNS record of a removed domain failed"),
        );
    throw domainNotFound();
  }
  return domainView(saved);
}

/**
 * Checks that a `zone` domain's record still exists and points at the origin: active when
 * it does, failed as `deleted` or `moved` when not.
 */
async function checkManagedDomain(
  deps: Pick<ServiceDeps, "db" | "domains" | "clock">,
  actor: Actor,
  row: Domain,
): Promise<Domain> {
  const dns = requireManagedDns(deps);
  const { failureReason: _previous, ...v } = verificationOf(row);
  const record =
    v.zoneId && row.cloudflareId ? await dns.getRecord(v.zoneId, row.cloudflareId) : null;
  const failureReason = !record
    ? "deleted"
    : pointsAtTarget(record, dns.target)
      ? undefined
      : "moved";
  return saveState(
    deps,
    actor,
    row,
    failureReason ? "failed" : "active",
    { ...v, checkedAt: deps.clock.now().toISOString(), ...(failureReason && { failureReason }) },
    row.cloudflareId,
  );
}

/** Checks the domain at Cloudflare and in DNS now; a domain that is not active is validated again. */
export async function refreshDomain(
  deps: Pick<ServiceDeps, "db" | "domains" | "clock" | "logger" | "limits">,
  principal: Principal,
  siteId: string,
  domainId: string,
): Promise<DomainView> {
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members");
  deps.limits?.take(principal, "domain");
  const row = await siteDomain(deps.db, site.id, domainId);
  if (row.kind === "zone") return domainView(await checkManagedDomain(deps, principal, row));
  if (row.kind !== "custom" || !row.cloudflareId) return domainView(row);
  const cloudflare = requireCloudflare(deps);
  const remote =
    row.status === "active"
      ? await cloudflare.get(row.cloudflareId)
      : await cloudflare.revalidate(row.cloudflareId);
  const updated = await applyState(deps, principal, row, remote, cloudflare.cnameTarget, {
    restartPending: row.status === "failed",
  });
  return domainView(updated);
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
    if (row.isPrimary) return domainView(row);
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
    return domainView(updated);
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
    if (!row.isPrimary) return domainView(row);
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
    return domainView(updated);
  });
}

/**
 * Removes the domain's custom hostname, or the DNS record the forge created for it, at
 * Cloudflare, then the domain; archived sites included. A `zone` domain only for a platform
 * admin.
 */
export async function removeDomain(
  deps: Pick<ServiceDeps, "db" | "domains">,
  principal: Principal,
  siteId: string,
  domainId: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "manage_members", {
    allowArchived: true,
  });
  const row = await siteDomain(deps.db, site.id, domainId);
  if (row.kind === "zone") requireZoneAdmin(principal);
  await deleteRemote(deps, row);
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
 * For an archived site: removes its custom hostnames, and the DNS records the forge
 * created for its `zone` domains, at Cloudflare and marks its domains of every kind
 * `failed` with `site_archived`. A domain whose removal fails keeps its id, so the poller,
 * or removing the domain, tries again. Running it again changes only what is not released
 * yet.
 */
export async function releaseSiteDomains(
  deps: Pick<ServiceDeps, "db" | "domains" | "logger">,
  actor: Actor,
  siteId: string,
): Promise<void> {
  const rows = await deps.db
    .select()
    .from(domains)
    .where(and(eq(domains.siteId, siteId), inArray(domains.kind, ownKinds)));
  for (const row of rows) {
    if (row.status === "failed" && verificationOf(row).failureReason === "site_archived") {
      await releaseAtCloudflare(deps, row);
      continue;
    }
    let cloudflareId = row.cloudflareId;
    if (cloudflareId && providerOf(deps, row))
      try {
        await deleteRemote(deps, row);
        cloudflareId = null;
      } catch (err) {
        deps.logger.warn({ err, domainId: row.id }, "Removing an archived site's domain failed");
      }
    await deps.db.transaction(async (tx) => {
      await tx
        .update(domains)
        .set({
          status: "failed",
          isPrimary: false,
          cloudflareId,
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
          removedAtCloudflare: row.cloudflareId !== null && cloudflareId === null,
        },
      });
    });
  }
}

const pollerActor: Actor = { kind: "system", name: "domain-poller" };

export type RefreshSummary = { checked: number; active: number; failed: number; pending: number };

/**
 * Checks domains at Cloudflare and in DNS: custom domains pending for up to seven days on
 * every call, older pending ones hourly, active domains of both kinds daily, every one
 * with `force`. A domain pending for more than fourteen days fails with `timed_out`.
 * Domains of archived sites are not checked but released, as are the custom hostnames of
 * unverified domains whose deletion at Cloudflare failed before. Reserved rows that never
 * got their custom hostname or DNS record are removed. A kind whose Cloudflare client is
 * not configured is skipped.
 */
export async function refreshDomains(
  deps: Pick<ServiceDeps, "db" | "domains" | "clock" | "logger">,
  options: { force?: boolean; actor?: Actor } = {},
): Promise<RefreshSummary> {
  const { cloudflare, managedDns } = deps.domains;
  if (!cloudflare && !managedDns) throw notConfigured();
  const actor = options.actor ?? pollerActor;
  const now = deps.clock.now().getTime();
  await deps.db
    .delete(domains)
    .where(
      and(
        inArray(domains.kind, ["custom", "zone"]),
        eq(domains.status, "pending"),
        isNull(domains.cloudflareId),
        lt(domains.createdAt, new Date(now - RESERVATION_MS)),
      ),
    );

  const unverified = await deps.db
    .select()
    .from(domains)
    .where(and(releasedUnverified, isNotNull(domains.cloudflareId)));
  for (const row of unverified) await releaseAtCloudflare(deps, row);

  const archived = await deps.db
    .selectDistinct({ siteId: domains.siteId })
    .from(domains)
    .innerJoin(sites, eq(sites.id, domains.siteId))
    .where(
      and(
        eq(sites.status, "archived"),
        inArray(domains.kind, ownKinds),
        sql`not (${domains.status} = 'failed' and ${domains.verification}->>'failureReason' = 'site_archived' and ${domains.cloudflareId} is null)`,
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
          inArray(domains.kind, ["custom", "zone"]),
          inArray(domains.status, ["pending", "active"]),
          ne(sites.status, "archived"),
        ),
      )
      .orderBy(asc(domains.createdAt))
  ).map((r) => r.domain);
  const summary: RefreshSummary = { checked: 0, active: 0, failed: 0, pending: 0 };
  for (const row of rows) {
    if (!row.cloudflareId || !providerOf(deps, row)) continue;
    const v = verificationOf(row);
    const checked = v.checkedAt ? Date.parse(v.checkedAt) : 0;
    const since = Date.parse(v.pendingSince ?? row.createdAt.toISOString());
    const due =
      options.force ||
      (row.status === "active"
        ? now - checked >= ACTIVE_CHECK_MS
        : now - since <= FRESH_MS || now - checked >= STALE_CHECK_MS);
    if (!due) continue;
    try {
      let updated: Domain;
      if (row.kind === "zone") updated = await checkManagedDomain(deps, actor, row);
      else {
        const custom = requireCloudflare(deps);
        const remote = await custom.get(row.cloudflareId);
        updated = await applyState(deps, actor, row, remote, custom.cnameTarget);
      }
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
  options: { force?: boolean; actor?: Actor } = {},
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
