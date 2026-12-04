import {
  type Answer,
  type CloudflareApi,
  cloudflareFailure,
  cloudflareRequest,
  failed,
} from "./cloudflare";

/**
 * DNS records in Cloudflare zones of the forge's own account. A hostname in one of the
 * zones the token can see is served by a proxied CNAME to the forge's origin (the
 * cluster's tunnel); Cloudflare's Universal SSL covers the zone's apex and one label below
 * it, so the hostname needs no certificate of its own.
 */

export type ManagedDnsSettings = CloudflareApi & {
  /** What the hostname's proxied CNAME points at: the tunnel's `<id>.cfargotunnel.com`. */
  target: string;
};

export type ManagedZone = { id: string; name: string };

/** The parts of a Cloudflare DNS record the forge reads. */
export type DnsRecord = {
  id: string;
  type: string;
  name: string;
  content: string;
  proxied?: boolean;
};

export interface ManagedDns {
  readonly target: string;
  /** The zone the token can see that holds the hostname, the closest one; null when none does. */
  findZone(hostname: string): Promise<ManagedZone | null>;
  /** Every record at exactly this name. */
  records(zoneId: string, hostname: string): Promise<DnsRecord[]>;
  /** A proxied CNAME from the hostname to the target. */
  createRecord(zoneId: string, hostname: string, comment: string): Promise<DnsRecord>;
  /** Null when the zone has no such record. */
  getRecord(zoneId: string, recordId: string): Promise<DnsRecord | null>;
  /** Succeeds when the record is already gone. */
  removeRecord(zoneId: string, recordId: string): Promise<void>;
}

/** Whether the record sends the hostname to the target through Cloudflare's proxy. */
export const pointsAtTarget = (record: DnsRecord, target: string) =>
  record.type === "CNAME" &&
  record.proxied === true &&
  record.content.toLowerCase().replace(/\.$/, "") === target;

/** The Cloudflare API client for the records of the forge's own zones. `fetch` is replaceable for tests. */
export function cloudflareManagedDns(
  settings: ManagedDnsSettings,
  fetchImpl: typeof fetch = fetch,
): ManagedDns {
  const request = cloudflareRequest(settings, fetchImpl);
  const recordsPath = (zoneId: string) => `/zones/${encodeURIComponent(zoneId)}/dns_records`;

  function resultOf<T>(answer: Answer): T {
    if (failed(answer) || answer.body?.result === undefined) throw cloudflareFailure(answer);
    return answer.body.result as T;
  }

  return {
    target: settings.target,
    async findZone(hostname) {
      const labels = hostname.split(".");
      for (let i = 0; i < labels.length - 1; i++) {
        const name = labels.slice(i).join(".");
        const zones = resultOf<ManagedZone[]>(
          await request("GET", `/zones?name=${encodeURIComponent(name)}&status=active`),
        );
        const zone = zones.find((z) => z.name === name);
        if (zone) return { id: zone.id, name: zone.name };
      }
      return null;
    },
    async records(zoneId, hostname) {
      return resultOf<DnsRecord[]>(
        await request(
          "GET",
          `${recordsPath(zoneId)}?name=${encodeURIComponent(hostname)}&per_page=100`,
        ),
      );
    },
    async createRecord(zoneId, hostname, comment) {
      return resultOf<DnsRecord>(
        await request("POST", recordsPath(zoneId), {
          type: "CNAME",
          name: hostname,
          content: settings.target,
          proxied: true,
          ttl: 1,
          comment,
        }),
      );
    },
    async getRecord(zoneId, recordId) {
      const answer = await request("GET", `${recordsPath(zoneId)}/${encodeURIComponent(recordId)}`);
      if (answer.status === 404) return null;
      return resultOf<DnsRecord>(answer);
    },
    async removeRecord(zoneId, recordId) {
      const answer = await request(
        "DELETE",
        `${recordsPath(zoneId)}/${encodeURIComponent(recordId)}`,
      );
      if (answer.status === 404) return;
      if (failed(answer)) throw cloudflareFailure(answer);
    },
  };
}
