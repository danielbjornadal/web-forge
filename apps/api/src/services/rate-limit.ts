import { actorLabel, type Principal } from "../auth/principal";
import { AppError } from "../errors";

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

/** What a principal may do only so often, each with the requests allowed per 10 minutes. */
export const costlyActions = {
  /** Uploads, imports and reprocessing of media. */
  media: 200,
  preview_link: 120,
  custom_section: 60,
  publish: 30,
  /** Adding and checking domains, which calls Cloudflare. */
  domain: 30,
  /** Saving and refreshing data sources, which fetch the address. */
  data_refresh: 60,
} as const;

export type CostlyAction = keyof typeof costlyActions;

/** Holds each API key and person to `costlyActions`, for REST and MCP alike. */
export type ActionLimiter = {
  /** Throws `rate_limited` when the principal has used up the action for now. */
  take(principal: Principal, action: CostlyAction): void;
};

export function actionLimiter(now?: () => number): ActionLimiter {
  const buckets = Object.fromEntries(
    Object.entries(costlyActions).map(([action, burst]) => [
      action,
      tokenBuckets({ burst, windowMs: 10 * 60_000, ...(now && { now }) }),
    ]),
  ) as Record<CostlyAction, TokenBuckets>;
  return {
    take(principal, action) {
      const wait = buckets[action].take(actorLabel(principal));
      if (wait === null) return;
      const retryAfterSeconds = Math.ceil(wait / 1000);
      throw new AppError(
        "rate_limited",
        `Too many requests of this kind; try again in ${retryAfterSeconds} s`,
        { reason: "action_limit", action, retryAfterSeconds },
      );
    },
  };
}
