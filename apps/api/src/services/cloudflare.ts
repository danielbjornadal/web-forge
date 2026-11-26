import { AppError } from "../errors";

/**
 * The custom hostnames of the forge's Cloudflare for SaaS zone. Cloudflare validates each
 * hostname and issues its certificate once the customer's DNS points at the CNAME target,
 * then proxies it to the zone's fallback origin.
 */

export type CloudflareSettings = {
  apiToken: string;
  zoneId: string;
  /** What customers point their hostname at with a CNAME record. */
  cnameTarget: string;
  /** `https://api.cloudflare.com/client/v4`, or a fake in tests. */
  apiBase: string;
  timeoutMs?: number;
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

type Envelope = {
  success?: boolean;
  errors?: { code?: number; message?: string }[];
  result?: unknown;
};

const DEFAULT_TIMEOUT_MS = 10_000;

/** Cloudflare's error codes for a hostname that exists on the zone already. */
const duplicateCodes = new Set([1406]);
const quotaPattern = /quota|limit|exceed/i;

const ssl = { method: "http", type: "dv", settings: { min_tls_version: "1.2" } } as const;

const unavailable = (reason: string, message: string) =>
  new AppError("cloudflare_failed", message, { reason });

/** The error a failed Cloudflare answer stands for. */
function failure(status: number, body: Envelope | null): AppError {
  const errors = body?.errors ?? [];
  const messages = errors.map((e) => e.message ?? "").filter((m) => m !== "");
  if (errors.some((e) => e.code !== undefined && duplicateCodes.has(e.code)))
    return new AppError("conflict", "The hostname is already a custom hostname of the zone", {
      reason: "hostname_on_zone",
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

/** The Cloudflare API client for the zone's custom hostnames. `fetch` is replaceable for tests. */
export function cloudflareCustomHostnames(
  settings: CloudflareSettings,
  fetchImpl: typeof fetch = fetch,
): CustomHostnames {
  const base = `${settings.apiBase.replace(/\/+$/, "")}/zones/${encodeURIComponent(settings.zoneId)}/custom_hostnames`;
  const timeoutMs = settings.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function call(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: Envelope | null }> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${settings.apiToken}`,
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
  }

  function hostnameOf(answer: { status: number; body: Envelope | null }): CustomHostname {
    const result = answer.body?.result as CustomHostname | undefined;
    if (answer.status >= 400 || answer.body?.success === false || !result?.id)
      throw failure(answer.status, answer.body);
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
      if (answer.status >= 400 || answer.body?.success === false)
        throw failure(answer.status, answer.body);
    },
  };
}
