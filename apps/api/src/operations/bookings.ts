import { bookingStatuses } from "@forge/db";
import { z } from "zod";
import { type BlockView, createBlock, deleteBlock, listBlocks } from "../services/bookings/blocks";
import {
  askForFeedback,
  bookingSlots,
  createBooking,
  createBookingInputSchema,
  getBooking,
  listBookings,
  slotsQuerySchema,
  updateBooking,
} from "../services/bookings/bookings";
import type { BookingView } from "../services/bookings/common";
import { customerId, employeeId, paging, serviceId, siteId } from "./inputs";
import { operation, removal } from "./operation";

const bookings = "/sites/:siteId/bookings" as const;
const blocks = "/sites/:siteId/booking-blocks" as const;

const bookingId = z.string().describe("from listBookings");
const instant = z.iso
  .datetime({ offset: true })
  .describe("a time with its offset, such as 2030-01-07T09:00:00+01:00");
const start = instant.describe("from listBookingSlots");
const notify = z
  .boolean()
  .describe(
    "e-mail the customer about it; ask when you do not know whether the business wants that",
  );

const askFeedback = z
  .boolean()
  .optional()
  .describe("false keeps the customer from being asked for feedback on it");

const booking: BookingView = {
  id: "8c9d0e1f-2a3b-4c4d-8e5f-607182930415",
  status: "confirmed",
  source: "website",
  startsAt: "2030-01-07T08:00:00.000Z",
  endsAt: "2030-01-07T09:00:00.000Z",
  busyUntil: "2030-01-07T09:00:00.000Z",
  arrivalWindow: false,
  address: "Bryggen 5",
  service: { id: "6a7b8c9d-…", name: "Dameklipp" },
  employee: { id: "7b8c9d0e-…", name: "Lene Haugland" },
  customer: {
    id: "5d0c9a34-…",
    name: "Kari Nordmann",
    email: "kari@example.com",
    phone: "+47 900 00 000",
    feedbackOptOut: false,
  },
  comment: "Første gang",
  given: { name: "Kari N.", phone: "+47 900 00 001" },
  consent: "…",
  reminderSentAt: "2030-01-06T08:00:00.000Z",
  askFeedback: true,
  feedbackSentAt: "2030-01-08T09:00:00.000Z",
  feedback: {
    id: "ae1f2a3b-4c5d-4e6f-8a71-829304152637",
    rating: 5,
    comment: "Ble akkurat som jeg ønsket.",
    status: "pending",
  },
  mailProblems: [{ to: "customer", status: "failed" }],
  createdAt: "2030-01-05T09:00:00.000Z",
  updatedAt: "2030-01-05T09:00:00.000Z",
};

const timeOff: BlockView = {
  id: "9d0e1f2a-3b4c-4d5e-9f60-718293041526",
  employeeId: booking.employee.id,
  startsAt: "2030-07-01T06:00:00.000Z",
  endsAt: "2030-07-15T06:00:00.000Z",
  note: "Ferie",
  createdAt: "2030-01-05T09:00:00.000Z",
};

/** The bookings of a site and the time off its employees take, as staff handle them. */
export const bookingOperations = [
  operation({
    name: "listBookings",
    route: `GET ${bookings}`,
    agents: "read",
    description:
      "The site's bookings, earliest first. status requested waits for an answer. Times are UTC, and the business works in Norwegian time. comment and address are what the visitor wrote, given the name and phone they gave where the customer's record has others, mailProblems the e-mails about it that failed, and feedback what the customer answered afterwards. Needs bookings.",
    input: z.strictObject({
      siteId,
      from: instant.optional().describe("starts at this time or later"),
      to: instant.optional().describe("starts before this time"),
      status: z.array(z.enum(bookingStatuses)).min(1).optional(),
      employeeId: employeeId.optional(),
      customerId: customerId.optional(),
      ...paging(500, 100),
    }),
    // A query holds the statuses as one text, with commas between them.
    run: ({ deps, principal }, { siteId: site, status, ...query }) =>
      listBookings(deps, principal, site, {
        ...query,
        ...(status !== undefined && { status: [status].flat().join(",") }),
      }),
    example: { items: [booking], total: 1 },
  }),
  operation({
    name: "createBooking",
    route: `POST ${bookings}`,
    agents: "confirm",
    module: "booking",
    status: 201,
    description:
      "Books a service for a customer, confirmed at once. Send customerId, or customer: a known e-mail address belongs to its customer, any other makes a new one. Only other bookings and time off refuse a time (slot_taken), not the opening hours. On a live site the employee is e-mailed, and the customer when notify is true; a reminder goes out either way. Needs bookings.",
    input: z.strictObject({
      siteId,
      serviceId,
      employeeId,
      startsAt: start,
      customerId: customerId.optional(),
      customer: createBookingInputSchema.shape.customer,
      address: createBookingInputSchema.shape.address.describe("where a visit takes place"),
      comment: createBookingInputSchema.shape.comment,
      askFeedback,
      notify,
    }),
    run: async ({ deps, principal }, { siteId: site, ...input }) => ({
      booking: await createBooking(deps, principal, site, input),
    }),
    example: { booking },
  }),
  operation({
    name: "getBooking",
    route: `GET ${bookings}/:bookingId`,
    agents: "read",
    description: "One booking, as listBookings answers it. Needs bookings.",
    input: z.strictObject({ siteId, bookingId }),
    run: async ({ deps, principal }, input) => ({
      booking: await getBooking(deps, principal, input.siteId, input.bookingId),
    }),
    example: { booking },
  }),
  operation({
    name: "updateBooking",
    route: `PATCH ${bookings}/:bookingId`,
    agents: "confirm",
    module: null,
    description:
      "Changes a booking's status or whether the customer is asked for feedback on it, or moves it to another start or employee. requested becomes confirmed, declined or cancelled; confirmed becomes cancelled, completed or no_show, and the last two can go back; declined and cancelled are final. On a live site the employee is e-mailed about a new time or a cancellation, and the customer when notify is true. Needs bookings.",
    input: z.strictObject({
      siteId,
      bookingId,
      status: z.enum(bookingStatuses).optional(),
      startsAt: start.optional(),
      employeeId: employeeId.optional(),
      askFeedback,
      notify,
    }),
    run: async ({ deps, principal }, { siteId: site, bookingId: id, ...input }) => ({
      booking: await updateBooking(deps, principal, site, id, input),
    }),
    example: { booking },
  }),
  operation({
    name: "askForFeedback",
    route: `POST ${bookings}/:bookingId/feedback-request`,
    agents: "confirm",
    module: "feedback",
    description:
      "E-mails the customer now and asks for a rating and a comment on a booking that took place, also one that ended before the site began to ask. Only on a live site with feedbackEnabled, and once per booking: feedbackSentAt tells that they have been asked. Needs bookings.",
    input: z.strictObject({ siteId, bookingId }),
    run: async ({ deps, principal }, input) => ({
      booking: await askForFeedback(deps, principal, input.siteId, input.bookingId),
    }),
    example: { booking },
  }),
  operation({
    name: "listBookingSlots",
    route: "GET /sites/:siteId/booking-slots",
    agents: "read",
    description:
      "The free start times of a service on each date, at most 42 days, with the employees free at each; full lists arrival windows without a place left. The notice visitors must give does not apply. Needs bookings.",
    input: z.strictObject({
      siteId,
      serviceId,
      employeeId: employeeId.optional(),
      from: slotsQuerySchema.shape.from.describe("a date, such as 2030-01-07"),
      to: slotsQuerySchema.shape.to.describe("the last date, included"),
      except: slotsQuerySchema.shape.except.describe(
        "the id of a booking you will move, whose time then counts as free",
      ),
    }),
    run: ({ deps, principal }, { siteId: site, ...query }) =>
      bookingSlots(deps, principal, site, query),
    example: {
      days: [
        {
          date: "2030-01-07",
          slots: [{ startsAt: "2030-01-07T08:00:00.000Z", employeeIds: ["7b8c9d0e-…"] }],
          full: ["2030-01-07T12:00:00.000Z"],
        },
      ],
    },
  }),
  operation({
    name: "listTimeOff",
    route: `GET ${blocks}`,
    agents: "read",
    description:
      "The time off that overlaps a period of at most a year, earliest first; employeeId is null for the whole business. Needs bookings.",
    input: z.strictObject({ siteId, from: instant, to: instant }),
    run: async ({ deps, principal }, { siteId: site, ...query }) => ({
      blocks: await listBlocks(deps, principal, site, query),
    }),
    answer: (listed) => ({ timeOff: listed.blocks }),
    example: { timeOff: [timeOff] },
  }),
  operation({
    name: "addTimeOff",
    route: `POST ${blocks}`,
    agents: "write",
    module: "booking",
    status: 201,
    description:
      "Keeps an employee, or the whole business without employeeId, from being booked for a period, such as a holiday. Bookings in it stay: find them with listBookings and ask what to do with each. Needs bookings.",
    input: z.strictObject({
      siteId,
      employeeId: employeeId.nullable().optional(),
      startsAt: instant,
      endsAt: instant,
      note: z.string().max(200).nullable().optional().describe("for the staff, such as Ferie"),
    }),
    run: async ({ deps, principal }, { siteId: site, ...input }) => ({
      block: await createBlock(deps, principal, site, input),
    }),
    answer: ({ block }) => ({ timeOff: block }),
    example: { timeOff },
  }),
  removal({
    name: "deleteTimeOff",
    route: `DELETE ${blocks}/:blockId`,
    description: "Deletes a period of time off, so it can be booked again. Needs bookings.",
    input: z.strictObject({ siteId, blockId: z.string().describe("from listTimeOff") }),
    run: ({ deps, principal }, input) => deleteBlock(deps, principal, input.siteId, input.blockId),
  }),
];
