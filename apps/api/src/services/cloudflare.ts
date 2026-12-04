import { AppError } from "../errors";

/**
 * The custom hostnames of the forge's Cloudflare for SaaS zone. Cloudflare validates each
 * hostname and issues its certificate once the customer's DNS points at the CNAME target,
 * then proxies it to the zone's fallback origin. The request and its error mapping are
 * shared with the managed DNS client in `cloudflare-dns.ts`.
 */

/** How the forge reaches the Cloudflare API. */
export type CloudflareApi = {
  apiToken: string;
  /** `https://api.cloudflare.com/client/v4`, or a fake in tests. */
  apiBase: string;
  timeoutMs?: number;
};

export type CloudflareSettings = CloudflareApi & {
  zoneId: string;
  /** What customers point their hostname at with a CNAME record. */
  cnameTarget: string;
};

/** The parts of a Cloudflare custom hostname the forge reads. */
export type CustomHostname = {
  id: string;
  hostname: string;
  /** Hostname activation: `pending`, `active`, `active_redeploying`, `moved`, `blocked`, `deleted`, … */
  status: string;
  ssl?: {
    /** Certificate issuance: `initializing`, `pending_validation`, …, `active`, `*_timed_out`, … */
    status?: string;
    validation_records?: { txt_name?: string; txt_value?: string }[];
    validation_errors?: { message?: string }[];
  };
  verification_errors?: string[];
};

export interface CustomHostnames {
  readonly cnameTarget: string;
  create(hostname: string): Promise<CustomHostname>;
  /** Null when Cloudflare has no such custom hostname. */
  get(id: string): Promise<CustomHostname | null>;
  /** Runs hostname and certificate validation again; null when Cloudflare has no such custom hostname. */
  revalidate(id: string): Promise<CustomHostname | null>;
  /** Succeeds when the custom hostname is already gone. */
  remove(id: string): Promise<void>;
}

export type Envelope = {
  success?: boolean;
  errors?: { code?: number; message?: string }[];
  result?: unknown;
};

export type Answer = { status: number; body: Envelope | null };

const DEFAULT_TIMEOUT_MS = 10_000;

/** Cloudflare's error codes for a hostname that exists on the zone already. */
const duplicateCodes = new Set([1406]);
/** Cloudflare's error codes for a DNS record that clashes with one at the same name. */
const recordExistsCodes = new Set([81053, 81057, 81058]);
const quotaPattern = /quota|limit|exceed/i;

const ssl = { method: "http", type: "dv", settings: { min_tls_version: "1.2" } } as const;

const unavailable = (reason: string, message: string) =>
  new AppError("cloudflare_failed", message, { reason });

/** The error a failed Cloudflare answer stands for. */
export function cloudflareFailure({ status, body }: Answer): AppError {
  const errors = body?.errors ?? [];
  const messages = errors.map((e) => e.message ?? "").filter((m) => m !== "");
  const has = (codes: Set<number>) => errors.some((e) => e.code !== undefined && codes.has(e.code));
  if (has(duplicateCodes))
    return new AppError("conflict", "The hostname is already a custom hostname of the zone", {
      reason: "hostname_on_zone",
    });
  if (has(recordExistsCodes))
    return new AppError("conflict", "The hostname already has a DNS record", {
      reason: "dns_record_exists",
    });
  if (status === 401 || status === 403)
    return unavailable("unauthorized", "Cloudflare refused the API token");
  if (status === 429) return unavailable("rate_limited", "Cloudflare is rate limiting requests");
  if (messages.some((m) => quotaPattern.test(m)))
    return unavailable("quota", "The Cloudflare zone has no room for more custom hostnames");
  if (status >= 400 && status < 500)
    return new AppError("invalid_hostname", "Cloudflare refused the hostname", {
      reason: "refused_by_cloudflare",
      messages,
    });
  return unavailable("error", `Cloudflare answered ${status}`);
}

/** Whether the answer failed: an HTTP error or `success: false`. */
export const failed = (answer: Answer) => answer.status >= 400 || answer.body?.success === false;

/** A request to the Cloudflare API, with the token and a timeout; `path` follows the API base. */
export function cloudflareRequest(
  api: CloudflareApi,
  fetchImpl: typeof fetch = fetch,
): (method: string, path: string, body?: unknown) => Promise<Answer> {
  const base = api.apiBase.replace(/\/+$/, "");
  const timeoutMs = api.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return async (method, path, body) => {
    let response: Response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${api.apiToken}`,
          ...(body !== undefined && { "Content-Type": "application/json" }),
        },
        ...(body !== undefined && { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError")
        throw unavailable("timeout", "Cloudflare did not answer in time");
      throw unavailable("network", "Cloudflare could not be reached");
    }
    const text = await response.text().catch(() => "");
    let parsed: Envelope | null = null;
    try {
      parsed = text === "" ? null : (JSON.parse(text) as Envelope);
    } catch {
      parsed = null;
    }
    return { status: response.status, body: parsed };
  };
}

/** The Cloudflare API client for the zone's custom hostnames. `fetch` is replaceable for tests. */
export function cloudflareCustomHostnames(
  settings: CloudflareSettings,
  fetchImpl: typeof fetch = fetch,
): CustomHostnames {
  const request = cloudflareRequest(settings, fetchImpl);
  const path = `/zones/${encodeURIComponent(settings.zoneId)}/custom_hostnames`;
  const call = (method: string, suffix: string, body?: unknown) =>
    request(method, `${path}${suffix}`, body);

  function hostnameOf(answer: Answer): CustomHostname {
    const result = answer.body?.result as CustomHostname | undefined;
    if (failed(answer) || !result?.id) throw cloudflareFailure(answer);
    return result;
  }

  return {
    cnameTarget: settings.cnameTarget,
    async create(hostname) {
      return hostnameOf(await call("POST", "", { hostname, ssl }));
    },
    async get(id) {
      const answer = await call("GET", `/${encodeURIComponent(id)}`);
      if (answer.status === 404) return null;
      return hostnameOf(answer);
    },
    async revalidate(id) {
      const answer = await call("PATCH", `/${encodeURIComponent(id)}`, { ssl });
      if (answer.status === 404) return null;
      return hostnameOf(answer);
    },
    async remove(id) {
      const answer = await call("DELETE", `/${encodeURIComponent(id)}`);
      if (answer.status === 404) return;
      if (failed(answer)) throw cloudflareFailure(answer);
    },
  };
}
