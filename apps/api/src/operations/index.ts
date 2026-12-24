import { customerOperations } from "./customers";
import { messageOperations } from "./messages";
import type { Operation } from "./operation";

/** The defined functions by area, as agents see them listed. */
export const areas: Readonly<Record<string, readonly Operation[]>> = {
  "Contact form messages": messageOperations,
  Customers: customerOperations,
};

/** Every defined function; their routes are matched in this order. */
export const operations: readonly Operation[] = Object.values(areas).flat();
