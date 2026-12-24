import { type Context, Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../../env";
import { getClaim, redeemClaim } from "../../services/claims";
import type { ServiceDeps } from "../../services/deps";
import { acceptInvite, getInvite, getMe } from "../../services/members";
import { readJson } from "./http";

/** The token of a claim or invite link: in the body, since proxies log addresses. */
const linkSchema = z.strictObject({ token: z.string().max(200) });

const linkToken = async (c: Context<AppEnv>) => linkSchema.parse(await readJson(c)).token;

/** What the person signed in to the Studio does with their own account. */
export function accountRoutes(deps: ServiceDeps) {
  return new Hono<AppEnv>()
    .get("/me", async (c) => c.json(await getMe(deps, c.get("principal"))))
    .post("/claims/lookup", async (c) =>
      c.json(await getClaim(deps, c.get("principal"), await linkToken(c))),
    )
    .post("/claims/redeem", async (c) =>
      c.json(await redeemClaim(deps, c.get("principal"), await linkToken(c))),
    )
    .post("/invites/lookup", async (c) =>
      c.json(await getInvite(deps, c.get("principal"), await linkToken(c))),
    )
    .post("/invites/accept", async (c) =>
      c.json(await acceptInvite(deps, c.get("principal"), await linkToken(c))),
    );
}
