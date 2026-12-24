import { customerOperations } from "./customers";
import { messageOperations } from "./messages";
import type { Operation } from "./operation";

/** Every defined function; their routes are matched in this order. */
export const operations: readonly Operation[] = [...messageOperations, ...customerOperations];
