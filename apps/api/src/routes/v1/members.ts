import { type Context, Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../../env";
import {
  type CreateClaimLinkInput,
  createClaimLink,
  getClaim,
  listClaimLinks,
  redeemClaim,
  revokeClaimLinks,
} from "../../services/claims";
import type { ServiceDeps } from "../../services/deps";
import {
  acceptInvite,
  type CreateInviteInput,
  createInvite,
  getInvite,
  getMe,
  listMembers,
  removeMember,
  revokeInvite,
  type UpdateMemberInput,
  updateMemberRoles,
} from "../../services/members";
import { readJson } from "./http";

/** The token of a claim or invite link: in the body, since proxies log addresses. */
const linkSchema = z.strictObject({ token: z.string().max(200) });

const linkToken = async (c: Context<AppEnv>) => linkSchema.parse(await readJson(c)).token;

/** People in the Studio: who is signed in, claim links, members and invitations. */
export function memberRoutes(deps: ServiceDeps) {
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
    )
    .get("/sites/:siteId/members", async (c) =>
      c.json(await listMembers(deps, c.get("principal"), c.req.param("siteId"))),
    )
    .patch("/sites/:siteId/members/:userId", async (c) => {
      const member = await updateMemberRoles(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        c.req.param("userId"),
        (await readJson(c)) as UpdateMemberInput,
      );
      return c.json({ member });
    })
    .delete("/sites/:siteId/members/:userId", async (c) => {
      await removeMember(deps, c.get("principal"), c.req.param("siteId"), c.req.param("userId"));
      return c.body(null, 204);
    })
    .post("/sites/:siteId/invites", async (c) => {
      const invite = await createInvite(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        (await readJson(c)) as CreateInviteInput,
      );
      return c.json(invite, 201);
    })
    .delete("/sites/:siteId/invites/:inviteId", async (c) => {
      await revokeInvite(deps, c.get("principal"), c.req.param("siteId"), c.req.param("inviteId"));
      return c.body(null, 204);
    })
    .get("/sites/:siteId/claim-links", async (c) =>
      c.json({
        claimLinks: await listClaimLinks(deps, c.get("principal"), c.req.param("siteId")),
      }),
    )
    .post("/sites/:siteId/claim-links", async (c) => {
      const link = await createClaimLink(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        (await readJson(c)) as CreateClaimLinkInput,
      );
      return c.json(link, 201);
    })
    .delete("/sites/:siteId/claim-links", async (c) =>
      c.json(await revokeClaimLinks(deps, c.get("principal"), c.req.param("siteId"))),
    );
}
