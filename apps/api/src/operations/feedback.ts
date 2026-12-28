import { feedbackStatuses } from "@forge/db";
import { z } from "zod";
import {
  deleteFeedback,
  type FeedbackView,
  listFeedback,
  updateFeedback,
  updateFeedbackInputSchema,
} from "../services/bookings/feedback";
import { paging, siteId } from "./inputs";
import { operation, removal } from "./operation";

const path = "/sites/:siteId/feedback" as const;

const feedbackId = z.string().describe("from listFeedback");

const feedback: FeedbackView = {
  id: "ae1f2a3b-4c5d-4e6f-8a71-829304152637",
  status: "pending",
  rating: 5,
  comment: "Ble akkurat som jeg ønsket.",
  displayName: "Kari N.",
  booking: {
    id: "8c9d0e1f-2a3b-4c4d-8e5f-607182930415",
    startsAt: "2030-01-07T08:00:00.000Z",
    service: "Dameklipp",
    employee: "Lene Haugland",
  },
  customer: { id: "5d0c9a34-…", name: "Kari Nordmann" },
  createdAt: "2030-01-08T10:00:00.000Z",
  updatedAt: "2030-01-08T10:00:00.000Z",
};

/** The feedback customers gave on their bookings, and which comments the website shows. */
export const feedbackOperations = [
  operation({
    name: "listFeedback",
    route: `GET ${path}`,
    agents: "read",
    description:
      "The ratings and comments customers gave after their bookings, newest first. pending waits for updateFeedback, published is shown by the site's reviews sections, hidden was taken off, and private has no comment or the customer keeps it off the website. displayName is the name shown with the comment, null when they gave none. Needs bookings.",
    input: z.strictObject({
      siteId,
      status: z.enum(feedbackStatuses).optional(),
      ...paging(200, 50),
    }),
    run: ({ deps, principal }, { siteId: site, ...query }) =>
      listFeedback(deps, principal, site, query),
    example: { items: [feedback], total: 1 },
  }),
  operation({
    name: "updateFeedback",
    route: `PATCH ${path}/:feedbackId`,
    agents: "confirm",
    module: "feedback",
    description:
      "Shows a customer's comment in the site's reviews sections (published), or keeps it off them (hidden). It takes effect within a few minutes, without publishing the site. private feedback stays private. Needs bookings.",
    input: z.strictObject({
      siteId,
      feedbackId,
      status: updateFeedbackInputSchema.shape.status,
    }),
    run: async ({ deps, principal }, { siteId: site, feedbackId: id, ...input }) => ({
      feedback: await updateFeedback(deps, principal, site, id, input),
    }),
    example: { feedback: { ...feedback, status: "published" } },
  }),
  removal({
    name: "deleteFeedback",
    route: `DELETE ${path}/:feedbackId`,
    description:
      "Deletes a customer's feedback for good, on the site too. They are not asked about the booking again. Needs bookings.",
    input: z.strictObject({ siteId, feedbackId }),
    run: ({ deps, principal }, input) =>
      deleteFeedback(deps, principal, input.siteId, input.feedbackId),
  }),
];
