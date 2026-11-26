import { createHash, timingSafeEqual } from "node:crypto";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../env";
import { AppError } from "../errors";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Requires `Authorization: Bearer <token>`, compared in constant time. */
export function bearerToken(token: string) {
  const expected = digest(token);
  return createMiddleware<AppEnv>(async (c, next) => {
    const match = /^Bearer\s+(\S+)\s*$/i.exec(c.req.header("authorization") ?? "");
    const given = digest(match?.[1] ?? "");
    if (!match || !timingSafeEqual(given, expected))
      throw new AppError("unauthorized", "A valid bearer token is required", undefined, {
        "WWW-Authenticate": "Bearer",
      });
    await next();
  });
}
