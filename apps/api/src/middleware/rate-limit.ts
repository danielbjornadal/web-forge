import { isIP } from "node:net";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import ipaddr from "ipaddr.js";
import type { AppEnv } from "../env";
import { AppError } from "../errors";
import { tokenBuckets } from "../services/rate-limit";

/** Ranges whose peers are the proxies and services in front of the API, whose visitor header is believed. */
const proxyRanges = new Set(["private", "loopback", "uniqueLocal", "linkLocal"]);

/** The renderer's own requests for previews, which all come from its address; the token is checked cheaply. */
const unlimitedPaths = new Set(["/v1/preview/document"]);

function peerAddress(c: Context<AppEnv>): string | undefined {
  try {
    const address = getConnInfo(c).remote.address;
    return address && isIP(address) ? address : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The address a request is counted by: the header `clientIpHeader` (`X-Real-IP`, or
 * `CF-Connecting-IP` behind Cloudflare) when the connection comes from a private or loopback
 * address, where the ingress runs, else the peer; an IPv6 address by its /64.
 */
export function clientKey(c: Context<AppEnv>, clientIpHeader: string): string {
  const peer = peerAddress(c);
  if (!peer) return "unknown";
  let ip = ipaddr.process(peer);
  if (proxyRanges.has(ip.range())) {
    const real = c.req.header(clientIpHeader)?.trim();
    if (real && ipaddr.isValid(real)) ip = ipaddr.process(real);
  }
  if (ip.kind() === "ipv4") return ip.toString();
  return `${(ip as ipaddr.IPv6).parts.slice(0, 4).join(":")}::/64`;
}

/**
 * Holds each client address to `burst` requests per `windowMs` across `/auth`, `/v1` and
 * `/mcp`, before authentication. Beyond it the answer is `429 rate_limited` with `Retry-After`.
 */
export function addressLimiter(options: {
  burst: number;
  windowMs: number;
  clientIpHeader: string;
  now?: () => number;
}) {
  const buckets = tokenBuckets(options);
  return createMiddleware<AppEnv>(async (c, next) => {
    if (unlimitedPaths.has(c.req.path)) return next();
    const wait = buckets.take(clientKey(c, options.clientIpHeader));
    if (wait === null) return next();
    const retryAfterSeconds = Math.ceil(wait / 1000);
    throw new AppError("rate_limited", "Too many requests; try again later", {
      reason: "address_limit",
      retryAfterSeconds,
    });
  });
}
