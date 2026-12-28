import { z } from "zod";
import {
  createClaimLink,
  createClaimLinkInputSchema,
  listClaimLinks,
  revokeClaimLinks,
} from "../services/claims";
import {
  createInvite,
  createInviteInputSchema,
  type InviteView,
  listMembers,
  type MemberView,
  removeMember,
  revokeInvite,
  updateMemberRoles,
} from "../services/members";
import { siteId, userId } from "./inputs";
import { operation, removal } from "./operation";

const site = "/sites/:siteId" as const;

const roles = createInviteInputSchema.shape.roles.describe(
  "owner: everything; editor: content, media, publishing, messages, booking setup; staff: messages, bookings, customers",
);

const member: MemberView = {
  userId: "71f5c6de-0c0e-4d0f-9f0a-3a5b7c9d1e2f",
  email: "kari@example.com",
  name: "Kari Nordmann",
  roles: ["owner"],
  isYou: false,
};

const invite: InviteView = {
  id: "a5d0c3b2-1e4f-4a6b-8c7d-9e0f1a2b3c4d",
  email: "ola@example.com",
  roles: ["staff"],
  expiresAt: "2030-01-19T09:00:00.000Z",
};

const claimLink = {
  id: "d4c3b2a1-6f5e-4d7c-8b9a-0f1e2d3c4b5a",
  email: "kari@example.com",
  status: "active" as const,
  expiresAt: "2030-01-19T09:00:00.000Z",
  usedAt: "2030-01-06T09:00:00.000Z",
  createdBy: "api_key:5f0c…",
  createdAt: "2030-01-05T09:00:00.000Z",
};

/** Who works on a site in the Studio, and the links that give people access to it. */
export const memberOperations = [
  operation({
    name: "listMembers",
    route: `GET ${site}/members`,
    agents: "read",
    description:
      "The people with access to the site in the Studio, owners first, and the invitations nobody has accepted yet. Needs workspace:admin.",
    input: z.strictObject({ siteId }),
    run: ({ deps, principal }, input) => listMembers(deps, principal, input.siteId),
    example: { members: [member], invites: [invite] },
  }),
  operation({
    name: "inviteMember",
    route: `POST ${site}/invites`,
    agents: "confirm",
    module: null,
    status: 201,
    description:
      "A single-use link, valid for 14 days, that makes the person signed in with the address a member. Web Forge does not send it, and shows it only now: give it to the person. Older invitations to the address stop working. Needs workspace:admin and members.",
    input: z.strictObject({ siteId, email: createInviteInputSchema.shape.email, roles }),
    run: ({ deps, principal }, { siteId: id, ...input }) =>
      createInvite(deps, principal, id, input),
    example: { url: "https://studio.example.com/invite#…", expiresAt: invite.expiresAt },
  }),
  operation({
    name: "updateMemberRoles",
    route: `PATCH ${site}/members/:userId`,
    agents: "confirm",
    module: null,
    description:
      "Replaces a member's roles. A site keeps at least one owner. Who stops being an owner loses the unused claim links and invitations they made. Needs workspace:admin and members.",
    input: z.strictObject({ siteId, userId, roles }),
    run: async ({ deps, principal }, { siteId: id, userId: user, ...input }) => ({
      member: await updateMemberRoles(deps, principal, id, user, input),
    }),
    example: { member },
  }),
  removal({
    name: "removeMember",
    route: `DELETE ${site}/members/:userId`,
    description:
      "Takes a person's access to the site away at once, with the unused links they made. A site keeps at least one owner. Needs workspace:admin and members.",
    input: z.strictObject({ siteId, userId }),
    run: ({ deps, principal }, input) => removeMember(deps, principal, input.siteId, input.userId),
  }),
  removal({
    name: "revokeInvite",
    route: `DELETE ${site}/invites/:inviteId`,
    description: "Stops an invitation nobody has accepted. Needs workspace:admin and members.",
    input: z.strictObject({ siteId, inviteId: z.string().describe("from listMembers") }),
    run: ({ deps, principal }, input) =>
      revokeInvite(deps, principal, input.siteId, input.inviteId),
  }),
  operation({
    name: "listClaimLinks",
    route: `GET ${site}/claim-links`,
    agents: "read",
    description:
      "The claim links made for the site, newest first, without the links themselves. status is active, used, revoked or expired; email is null when anyone may use it. Needs workspace:admin.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => ({
      claimLinks: await listClaimLinks(deps, principal, input.siteId),
    }),
    example: { claimLinks: [claimLink] },
  }),
  operation({
    name: "createClaimLink",
    route: `POST ${site}/claim-links`,
    agents: "confirm",
    module: null,
    status: 201,
    description:
      "A single-use link for the business owner to take over a site nobody has claimed: they sign in to the Studio and own it, and it goes live. It is shown only now, and older unused links stop working. With email, only that account can use it. Needs workspace:admin.",
    input: z.strictObject({ siteId, ...createClaimLinkInputSchema.shape }),
    run: ({ deps, principal }, { siteId: id, ...input }) =>
      createClaimLink(deps, principal, id, input),
    answer: ({ url, expiresAt }) => ({ url, expiresAt }),
    example: { url: "https://studio.example.com/claim#…", expiresAt: claimLink.expiresAt },
  }),
  operation({
    name: "revokeClaimLinks",
    route: `DELETE ${site}/claim-links`,
    agents: "confirm",
    module: null,
    description:
      "Stops every unused claim link of the site, such as one sent to the wrong person. Needs workspace:admin.",
    input: z.strictObject({ siteId }),
    run: ({ deps, principal }, input) => revokeClaimLinks(deps, principal, input.siteId),
    example: { revoked: 1 },
  }),
];
