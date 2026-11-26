import type { Database } from "@forge/db";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../env";
import { AppError } from "../errors";
import type { Clock } from "../services/deps";
import { authenticateApiKey } from "./api-keys";

/** Requires `Authorization: Bearer <API key>` and sets `principal`. */
export function bearerAuth(db: Database, clock: Clock) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const match = /^Bearer[ \t]+(\S+)[ \t]*$/i.exec(c.req.header("authorization") ?? "");
    if (!match?.[1])
      throw new AppError("unauthorized", "Send an API key as Authorization: Bearer <key>");
    const principal = await authenticateApiKey(db, match[1], clock.now());
    if (!principal) throw new AppError("unauthorized", "The API key is invalid or revoked");
    c.set("principal", principal);
    await next();
  });
}
