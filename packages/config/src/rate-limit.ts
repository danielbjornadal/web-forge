import ipaddr from "ipaddr.js";

/** The most keys a set of buckets keeps; past it the least recently used goes, starting full again. */
const MAX_KEYS = 50_000;

export type TokenBuckets = {
  /** Takes one request for `key`: null when it may go ahead, else the milliseconds until it may. */
  take(key: string): number | null;
};

/**
 * Token buckets by key, each holding up to `burst` requests and refilling `burst` of them
 * over `windowMs`: bursts pass, a steady flood is held to `burst` per window. In memory,
 * per API process.
 */
export function tokenBuckets(options: {
  burst: number;
  windowMs: number;
  now?: () => number;
}): TokenBuckets {
  const { burst, windowMs } = options;
  const now = options.now ?? Date.now;
  const rate = burst / windowMs;
  const buckets = new Map<string, { tokens: number; at: number }>();
  return {
    take(key) {
      const at = now();
      const bucket = buckets.get(key);
      const tokens = bucket ? Math.min(burst, bucket.tokens + (at - bucket.at) * rate) : burst;
      buckets.delete(key);
      buckets.set(key, { tokens: tokens >= 1 ? tokens - 1 : tokens, at });
      if (buckets.size > MAX_KEYS) {
        const [oldest] = buckets.keys();
        if (oldest !== undefined) buckets.delete(oldest);
      }
      return tokens >= 1 ? null : Math.ceil((1 - tokens) / rate);
    },
  };
}

/**
 * The part of an address that names a visitor, to count them by: the whole IPv4 address, the
 * /64 of IPv6. Null when `ip` is not an address.
 */
export function addressKey(ip: string | undefined): string | null {
  if (!ip || !(ipaddr.IPv4.isValidFourPartDecimal(ip) || ipaddr.IPv6.isValid(ip))) return null;
  const address = ipaddr.process(ip);
  if (address.kind() === "ipv4") return address.toString();
  return `${(address as ipaddr.IPv6).parts.slice(0, 4).join(":")}::/64`;
}
