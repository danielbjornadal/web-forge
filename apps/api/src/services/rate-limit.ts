import { type TokenBuckets, tokenBuckets } from "@forge/config/rate-limit";
import { actorLabel, type Principal } from "../auth/principal";
import { AppError } from "../errors";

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
  /** Booking for a customer and changing bookings, which e-mail them. */
  booking_change: 120,
  /** Running an agent's script, which can make many calls. */
  script: 60,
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
