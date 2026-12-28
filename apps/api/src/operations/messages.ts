import { submissionStatuses } from "@forge/db";
import { z } from "zod";
import {
  deleteSubmission,
  getSubmission,
  listSubmissions,
  type SubmissionView,
  updateSubmission,
} from "../services/forms/inbox";
import { paging, siteId, submissionId } from "./inputs";
import { operation, removal } from "./operation";

const messages = "/sites/:siteId/form-submissions" as const;

const message: SubmissionView = {
  id: "0b8e6f0e-5a53-4c0e-9a53-0f6f3c1b7c11",
  createdAt: "2030-01-07T08:12:00.000Z",
  pagePath: "/kontakt",
  sectionId: "contact",
  status: "new",
  data: { name: "Kari Nordmann", email: "kari@example.com", message: "Har dere ledig time?" },
  mailStatus: "sent",
  customer: null,
};

/** The inbox of a site's contact forms. */
export const messageOperations = [
  operation({
    name: "listMessages",
    route: `GET ${messages}`,
    agents: "read",
    description:
      "The messages sent with the site's contact forms, newest first. data holds what the visitor filled in: name, email, phone, message and consent, each only when given. status is new until somebody opens the message, then read until it is answered. customer is the site's customer with the sender's e-mail address, null without one, and left out for a key without bookings. Needs sites:write.",
    input: z.strictObject({
      siteId,
      status: z.enum(submissionStatuses).optional(),
      ...paging(200, 50),
    }),
    run: ({ deps, principal }, { siteId: site, ...query }) =>
      listSubmissions(deps, principal, site, query),
    example: { items: [message], total: 1 },
  }),
  operation({
    name: "getMessage",
    route: `GET ${messages}/:submissionId`,
    agents: "read",
    description:
      "One contact form message. Reading it leaves its status as it is. Needs sites:write.",
    input: z.strictObject({ siteId, submissionId }),
    run: async ({ deps, principal }, input) => ({
      submission: await getSubmission(deps, principal, input.siteId, input.submissionId),
    }),
    example: { submission: message },
  }),
  operation({
    name: "updateMessage",
    route: `PATCH ${messages}/:submissionId`,
    agents: "write",
    module: null,
    description:
      "Marks a contact form message new, read, answered or spam. Nobody is e-mailed. Needs sites:write.",
    input: z.strictObject({ siteId, submissionId, status: z.enum(submissionStatuses) }),
    run: async ({ deps, principal }, { siteId: site, submissionId: id, ...input }) => ({
      submission: await updateSubmission(deps, principal, site, id, input),
    }),
    example: { submission: { ...message, status: "answered" } },
  }),
  removal({
    name: "deleteMessage",
    route: `DELETE ${messages}/:submissionId`,
    description: "Deletes a contact form message for good. Needs sites:write.",
    input: z.strictObject({ siteId, submissionId }),
    run: ({ deps, principal }, input) =>
      deleteSubmission(deps, principal, input.siteId, input.submissionId),
  }),
];
