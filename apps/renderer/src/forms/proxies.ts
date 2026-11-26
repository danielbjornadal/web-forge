import { BlockList, isIP } from "node:net";

/** The private and loopback ranges, where the proxies in front of the renderer run. */
export const defaultTrustedProxies =
  "127.0.0.0/8,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fc00::/7";

/**
 * The addresses whose `X-Real-IP` the renderer believes, from comma-separated CIDRs
 * (`10.0.0.0/8`, `fc00::/7`) or single addresses. Returns the problems instead when an
 * entry is not one.
 */
export function parseTrustedProxies(value: string): BlockList | { problems: string[] } {
  const list = new BlockList();
  const problems: string[] = [];
  for (const entry of value.split(",").map((part) => part.trim())) {
    if (entry === "") continue;
    const [network = "", prefix, extra] = entry.split("/");
    const family = isIP(network);
    const bits = prefix === undefined ? (family === 6 ? 128 : 32) : Number(prefix);
    if (
      family === 0 ||
      extra !== undefined ||
      (prefix !== undefined && !/^\d{1,3}$/.test(prefix)) ||
      bits > (family === 6 ? 128 : 32)
    ) {
      problems.push(`Not an address or CIDR: ${entry}`);
      continue;
    }
    list.addSubnet(network, bits, family === 6 ? "ipv6" : "ipv4");
  }
  return problems.length > 0 ? { problems } : list;
}

/** Whether `address` lies in the list; IPv4 addresses mapped to IPv6 match IPv4 ranges. */
export function isTrusted(list: BlockList, address: string): boolean {
  const family = isIP(address);
  return family !== 0 && list.check(address, family === 6 ? "ipv6" : "ipv4");
}
