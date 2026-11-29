import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../../env";
import { AppError } from "../../errors";

export const JSON_BODY_LIMIT = 1024 * 1024;

const jsonLimit = bodyLimit({
  maxSize: JSON_BODY_LIMIT,
  onError: () => {
    throw new AppError(
      "payload_too_large",
      `A request body may be at most ${JSON_BODY_LIMIT} bytes`,
      {
        maxBytes: JSON_BODY_LIMIT,
      },
    );
  },
});

const uploadPath = /^\/v1\/sites\/[^/]+\/media\/?$/;

/** Caps request bodies at 1 MB, except media uploads, which the media service caps per kind. */
export const requestBodyLimit = createMiddleware<AppEnv>((c, next) =>
  c.req.method === "POST" && uploadPath.test(c.req.path) ? next() : jsonLimit(c, next),
);

/** The JSON body; an empty body reads as `{}`. */
export async function readJson(c: Context<AppEnv>): Promise<unknown> {
  const text = await c.req.text();
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError("validation_failed", "The body is not valid JSON");
  }
}

/** A required integer query parameter, such as `?revision=3`. */
export function intQuery(c: Context<AppEnv>, name: string): number {
  const raw = c.req.query(name);
  const value = Number(raw);
  if (raw === undefined || !Number.isInteger(value))
    throw new AppError("validation_failed", `The query parameter ${name} must be an integer`, [
      { path: [name], message: "Expected an integer" },
    ]);
  return value;
}
