import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { listClaimLinks, revokeClaimLinks } from "../../services/claims";
import {
  createInvite,
  createInviteInputSchema,
  listMembers,
  removeMember,
  revokeInvite,
  updateMemberRoles,
} from "../../services/members";
import { siteId } from "../inputs";
import { annotations, defineTool, type ToolContext } from "../tool";
import { osloTime } from "../views";

const userId = z.string().describe("The member's userId; forge_list_members lists them.");

const roles = createInviteInputSchema.shape.roles.describe(
  "One or more roles. owner: everything, members and domains included. editor: content, media, publishing, messages and the booking setup. staff: messages, bookings and customers.",
);

const changing = "Needs the scopes workspace:admin and members.";

/** Who works on a site in the Studio, and the links that give people access to it. */
export function registerMemberTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal } = ctx;

  defineTool(
    server,
    ctx,
    "forge_list_members",
    {
      title: "List members",
      description:
        "The people who work on the site in the Studio, owners first, with their roles, and the invitations nobody has accepted yet. Needs the workspace:admin scope.",
      input: z.strictObject({ siteId }),
      output: z.looseObject({
        members: z.array(z.looseObject({ userId: z.string() })),
        invites: z.array(z.looseObject({ id: z.string() })),
      }),
      annotations: annotations.read,
    },
    async ({ siteId: site }) => {
      const { members, invites } = await listMembers(deps, principal, site);
      return {
        summary: `${members.length} members, ${invites.length} open invitations`,
        data: { members, invites },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_invite_member",
    {
      title: "Invite a member",
      description: `Creates a single-use link that makes the person signed in to the Studio with the e-mail address a member of the site. It works for 14 days, and older invitations to the address stop working. Web Forge does not send it: give the link to the person. Invite only people the site's owner or the operator asked for. ${changing}`,
      input: z.strictObject({
        siteId,
        email: createInviteInputSchema.shape.email.describe(
          "The address the person signs in to the Studio with.",
        ),
        roles,
      }),
      output: z.looseObject({ url: z.string(), expiresAt: z.string() }),
      annotations: annotations.create,
    },
    async ({ siteId: site, ...input }) => {
      const { url, expiresAt } = await createInvite(deps, principal, site, input);
      return {
        summary: `Invitation, valid until ${osloTime(expiresAt)}: ${url}. It is shown only now; pass it to the person.`,
        data: { url, expiresAt },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_update_member_roles",
    {
      title: "Change a member's roles",
      description: `Replaces a member's roles with the ones sent. A site keeps at least one owner. A member who stops being an owner loses the unused claim links and invitations they made. ${changing}`,
      input: z.strictObject({ siteId, userId, roles }),
      output: z.looseObject({ member: z.looseObject({ userId: z.string() }) }),
      annotations: { ...annotations.update, destructiveHint: true },
    },
    async ({ siteId: site, userId: user, roles: chosen }) => {
      const member = await updateMemberRoles(deps, principal, site, user, { roles: chosen });
      return {
        summary: `Member ${member.userId} is ${member.roles.join(" and ")}.`,
        data: { member },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_remove_member",
    {
      title: "Remove a member",
      description: `Takes a person's access to the site away at once, with the unused claim links and invitations they made. A site keeps at least one owner. ${changing}`,
      input: z.strictObject({ siteId, userId }),
      output: z.looseObject({ removed: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site, userId: user }) => {
      await removeMember(deps, principal, site, user);
      return { summary: `Removed member ${user}.`, data: { removed: user } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_revoke_invite",
    {
      title: "Withdraw an invitation",
      description: `Stops an invitation nobody has accepted. ${changing}`,
      input: z.strictObject({
        siteId,
        inviteId: z.string().describe("The invitation's id; forge_list_members lists them."),
      }),
      output: z.looseObject({ revoked: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site, inviteId }) => {
      await revokeInvite(deps, principal, site, inviteId);
      return { summary: `Withdrew invitation ${inviteId}.`, data: { revoked: inviteId } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_list_claim_links",
    {
      title: "List claim links",
      description:
        "The claim links made for the site, newest first, with their status (active, used, revoked or expired), expiry and the address each is limited to. The links themselves are shown only when they are made. Needs the workspace:admin scope.",
      input: z.strictObject({ siteId }),
      output: z.looseObject({ claimLinks: z.array(z.looseObject({ id: z.string() })) }),
      annotations: annotations.read,
    },
    async ({ siteId: site }) => {
      const claimLinks = await listClaimLinks(deps, principal, site);
      const active = claimLinks.filter((link) => link.status === "active").length;
      return {
        summary: `${claimLinks.length} claim links, ${active} active`,
        data: { claimLinks },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_revoke_claim_links",
    {
      title: "Revoke claim links",
      description:
        "Stops every unused claim link of the site, such as one sent to the wrong person. forge_create_claim_link makes a new one. Needs the workspace:admin scope.",
      input: z.strictObject({ siteId }),
      output: z.looseObject({ revoked: z.number() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site }) => {
      const { revoked } = await revokeClaimLinks(deps, principal, site);
      return { summary: `Revoked ${revoked} claim links.`, data: { revoked } };
    },
  );
}
