import { createHmac, timingSafeEqual } from "node:crypto";

/** A post sooner than this after the page was rendered is taken for a bot. */
export const MIN_FORM_AGE_SECONDS = 3;
/** A form rendered longer ago than this is refused; reloading the page renews it. */
export const MAX_FORM_AGE_SECONDS = 24 * 60 * 60;
/** How far a time stamp may lie in the future, for clocks of replicas that differ. */
const MAX_CLOCK_SKEW_SECONDS = 60;

type Binding = { siteId: string; sectionId: string };

function signature(secret: string, seconds: number, binding: Binding): string {
  return createHmac("sha256", secret)
    .update(`${seconds}.${binding.siteId}.${binding.sectionId}`)
    .digest("base64url");
}

/** `<unix seconds>.<signature>`: when a section's form was rendered, signed for that site and section. */
export function signFormToken(secret: string, binding: Binding, now: Date): string {
  const seconds = Math.floor(now.getTime() / 1000);
  return `${seconds}.${signature(secret, seconds, binding)}`;
}

export type FormTokenCheck = "ok" | "too_fast" | "invalid";

/**
 * Checks the `_ts` a form carried: signed for this site and section, rendered at most 24 h
 * ago. Up to 60 s in the future counts as another replica's clock and is accepted; only a
 * post 0 to 3 s after the signed time counts as too fast.
 */
export function checkFormToken(
  secret: string,
  token: string | undefined,
  binding: Binding,
  now: Date,
): FormTokenCheck {
  const match = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token ?? "");
  if (!match?.[1] || !match[2]) return "invalid";
  const seconds = Number(match[1]);
  const expected = Buffer.from(signature(secret, seconds, binding));
  const given = Buffer.from(match[2]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return "invalid";
  const age = now.getTime() / 1000 - seconds;
  if (age < -MAX_CLOCK_SKEW_SECONDS || age > MAX_FORM_AGE_SECONDS) return "invalid";
  return age >= 0 && age < MIN_FORM_AGE_SECONDS ? "too_fast" : "ok";
}
