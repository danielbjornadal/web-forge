import type { ClaimLinkInput } from "../../api/types";

export const claimLinkDays = [1, 3, 7, 14, 30] as const;
export const defaultClaimLinkDays = 14;

/** What the claim link form sends: the e-mail only when one is filled in. */
export function claimLinkInput(email: string, ttlDays: number): ClaimLinkInput {
  const address = email.trim();
  return address ? { email: address, ttlDays } : { ttlDays };
}
