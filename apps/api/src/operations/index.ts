import { customerOperations } from "./customers";
import { domainOperations } from "./domains";
import { memberOperations } from "./members";
import { messageOperations } from "./messages";
import type { Operation } from "./operation";
import { publishingOperations } from "./publishing";
import { siteOperations } from "./sites";

/** The defined functions by area, as agents see them listed. */
export const areas: Readonly<Record<string, readonly Operation[]>> = {
  Sites: siteOperations,
  Publishing: publishingOperations,
  Domains: domainOperations,
  "Members and claim links": memberOperations,
  "Contact form messages": messageOperations,
  Customers: customerOperations,
};

/** Every defined function; their routes are matched in this order. */
export const operations: readonly Operation[] = Object.values(areas).flat();
