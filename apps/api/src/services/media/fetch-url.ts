import { lookup } from "node:dns/promises";
import { isIP, type LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import ipaddr from "ipaddr.js";
import { Agent, request } from "undici";
import { AppError } from "../../errors";

export type ResolvedAddress = { address: string; family: 4 | 6 };

export type FetchResponse = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Readable;
};

/** Request headers that replace the transport's defaults (`user-agent`, `accept`). */
export type FetchHeaders = Record<string, string>;

/** DNS and HTTP for fetches by URL. `request` must connect to one of `addresses` only. */
export type UrlFetchTransport = {
  resolve(hostname: string): Promise<ResolvedAddress[]>;
  request(
    url: URL,
    addresses: ResolvedAddress[],
    signal: AbortSignal,
    headers?: FetchHeaders,
  ): Promise<FetchResponse>;
};

export type FetchPolicy = {
  /** Ports besides 80 and 443 that may be used. */
  extraPorts: readonly number[];
  /** Skips the address check; tests only. */
  allowPrivate: boolean;
  maxRedirects: number;
};

/**
 * Whether an address is a public unicast address. Refuses private, loopback,
 * link-local, carrier-grade NAT, multicast, reserved, documentation and unique local
 * ranges. An IPv4-mapped IPv6 address is judged by the IPv4 address it carries;
 * NAT64, 6to4 and Teredo addresses are refused.
 */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  let ip = ipaddr.parse(address);
  if (ip.kind() === "ipv6" && (ip as ipaddr.IPv6).isIPv4MappedAddress())
    ip = (ip as ipaddr.IPv6).toIPv4Address();
  return ip.range() === "unicast";
}

/**
 * Drops a response body that will not be read. An undici body emits `error` when it is
 * destroyed unread, which would crash the process without a listener.
 */
export function discardBody(body: Readable): void {
  body.on("error", () => {});
  body.destroy();
}

const refused = (message: string, reason: string) =>
  new AppError("url_not_allowed", message, { reason });

/** Checks an address before connecting: scheme, credentials and port. */
function checkUrl(url: URL, policy: FetchPolicy): void {
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw refused("Only http and https addresses can be imported", "scheme");
  if (url.username || url.password)
    throw refused("Addresses with credentials are refused", "credentials");
  if (
    url.port !== "" &&
    !["80", "443"].includes(url.port) &&
    !policy.extraPorts.includes(Number(url.port))
  )
    throw refused(`Port ${url.port} is not allowed`, "port");
}

async function vettedAddresses(
  url: URL,
  transport: UrlFetchTransport,
  policy: FetchPolicy,
): Promise<ResolvedAddress[]> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const literal = isIP(host);
  let addresses: ResolvedAddress[];
  if (literal) addresses = [{ address: host, family: literal as 4 | 6 }];
  else {
    try {
      addresses = await transport.resolve(host);
    } catch {
      throw new AppError("fetch_failed", `The host ${host} could not be resolved`);
    }
  }
  if (addresses.length === 0) throw new AppError("fetch_failed", `The host ${host} has no address`);
  if (!policy.allowPrivate && !addresses.every((a) => isPublicAddress(a.address)))
    throw refused(`The host ${host} is not a public address`, "private_address");
  return addresses;
}

const redirectStatuses = new Set([301, 302, 303, 307, 308]);

function header(headers: FetchResponse["headers"], name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * GETs a public http(s) address. Every hop (at most `maxRedirects` redirects) is
 * checked before connecting, and the connection goes to the vetted address, so a
 * second DNS answer cannot point it elsewhere. Sends no credentials or cookies.
 */
export async function fetchPublicUrl(
  input: string,
  transport: UrlFetchTransport,
  policy: FetchPolicy,
  signal: AbortSignal,
  headers?: FetchHeaders,
): Promise<{ url: URL; response: FetchResponse }> {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw refused("Not a valid address", "invalid_url");
  }
  for (let hop = 0; ; hop++) {
    checkUrl(url, policy);
    const addresses = await vettedAddresses(url, transport, policy);
    let response: FetchResponse;
    try {
      response = await transport.request(url, addresses, signal, headers);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        "fetch_failed",
        signal.aborted ? "The download timed out" : `The address could not be fetched`,
      );
    }
    const location = header(response.headers, "location");
    if (redirectStatuses.has(response.status) && location) {
      discardBody(response.body);
      if (hop >= policy.maxRedirects)
        throw new AppError("fetch_failed", `More than ${policy.maxRedirects} redirects`);
      try {
        url = new URL(location, url);
      } catch {
        throw new AppError("fetch_failed", "The redirect goes to an invalid address");
      }
      continue;
    }
    if (response.status < 200 || response.status > 299) {
      discardBody(response.body);
      throw new AppError("fetch_failed", `The address answered ${response.status}`, {
        status: response.status,
      });
    }
    return { url, response };
  }
}

/** The transport of the running API: the system resolver and undici, pinned to the vetted address. */
export const nodeFetchTransport: UrlFetchTransport = {
  async resolve(hostname) {
    const found = await lookup(hostname, { all: true, verbatim: true });
    return found.map((a) => ({ address: a.address, family: a.family === 6 ? 6 : 4 }));
  },
  async request(url, addresses, signal, headers) {
    const pinned: LookupFunction = (_hostname, options, callback) => {
      if (options.all) callback(null, addresses);
      else {
        const [first] = addresses;
        if (!first) callback(new Error("No vetted address"), "", 4);
        else callback(null, first.address, first.family);
      }
    };
    const agent = new Agent({ connect: { lookup: pinned }, connections: 1 });
    try {
      const response = await request(url, {
        dispatcher: agent,
        method: "GET",
        headers: { "user-agent": "WebForge-MediaImport/1", accept: "*/*", ...headers },
        signal,
      });
      const body = response.body as unknown as Readable;
      body.once("close", () => void agent.close());
      return { status: response.statusCode, headers: response.headers, body };
    } catch (error) {
      void agent.close();
      throw error;
    }
  },
};
