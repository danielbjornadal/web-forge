import { Hono } from "hono";
import type { AppEnv } from "../../env";
import { AppError } from "../../errors";
import type { ServiceDeps } from "../../services/deps";
import { getPreviewDocument } from "../../services/preview";

/** The draft behind a preview link, for the renderer: `Authorization: Preview <token>`. */
export function previewRoutes(deps: ServiceDeps) {
  return new Hono<AppEnv>().get("/preview/document", async (c) => {
    const match = /^Preview[ \t]+(\S+)[ \t]*$/i.exec(c.req.header("authorization") ?? "");
    if (!match?.[1])
      throw new AppError(
        "invalid_preview_token",
        "Send the token as Authorization: Preview <token>",
      );
    c.header("cache-control", "no-store");
    return c.json(await getPreviewDocument(deps, match[1]));
  });
}
