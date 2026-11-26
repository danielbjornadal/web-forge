import type { Principal } from "./auth/principal";
import type { Logger } from "./logger";

/** Hono environment of every route: per-request variables set by middleware. */
export type AppEnv = {
  Variables: {
    requestId: string;
    /** Child logger carrying the request id. */
    logger: Logger;
    /** Who makes the request; set by the authentication middleware of `/v1`. */
    principal: Principal;
  };
};
