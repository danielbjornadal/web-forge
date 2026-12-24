import { bookingStatuses } from "@forge/db";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createBlock, deleteBlock, listBlocks } from "../../services/bookings/blocks";
import {
  bookingSlots,
  createBooking,
  createBookingInputSchema,
  getBooking,
  listBookings,
  slotsQuerySchema,
  updateBooking,
} from "../../services/bookings/bookings";
import type { BookingView } from "../../services/bookings/common";
import { customerId, employeeId, instant, paging, siteId, visitorText } from "../inputs";
import { annotations, defineTool, type ToolContext } from "../tool";
import { osloTime } from "../views";

const bookingId = z.string().describe("The booking's id; forge_list_bookings lists them.");
const serviceId = z.string().describe("The service's id; forge_get_booking_setup lists them.");

const bookingOutput = z.looseObject({
  booking: z.looseObject({ id: z.string(), status: z.string(), startsAt: z.string() }),
});

/** Changes a booking and may e-mail the customer and the employee about it. */
const changesBooking = { ...annotations.update, destructiveHint: true, openWorldHint: true };

const answer = (booking: BookingView, done = "Booking") => ({
  summary: `${done} ${booking.id}: ${booking.service.name} with ${booking.employee.name}, ${osloTime(booking.startsAt)}, ${booking.status}.`,
  data: { booking },
});

/** The bookings of a site and the time off its employees take, as staff handle them. */
export function registerBookingCalendarTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal } = ctx;

  defineTool(
    server,
    ctx,
    "forge_list_bookings",
    {
      title: "List bookings",
      description: `The site's bookings, earliest first, each with its service, employee, customer, times (UTC), status, the visitor's comment and address, and mailProblems, the e-mails about it that failed. Give from and to for a period; status requested lists what waits for an answer. ${visitorText} Needs the bookings scope.`,
      input: z.strictObject({
        siteId,
        from: instant.optional().describe("Bookings that start at this time or later."),
        to: instant.optional().describe("Bookings that start before this time."),
        status: z.array(z.enum(bookingStatuses)).min(1).optional(),
        employeeId: employeeId.optional(),
        customerId: customerId.optional(),
        ...paging(500, 100),
      }),
      output: z.looseObject({
        bookings: z.array(z.looseObject({ id: z.string() })),
        total: z.number(),
      }),
      annotations: annotations.read,
    },
    async ({ siteId: site, status, ...query }) => {
      const { items, total } = await listBookings(deps, principal, site, {
        ...query,
        ...(status && { status: status.join(",") }),
      });
      return {
        summary: `${items.length} of ${total} bookings`,
        data: { bookings: items, total },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_get_booking",
    {
      title: "Get a booking",
      description: `One booking, as forge_list_bookings answers it. ${visitorText} Needs the bookings scope.`,
      input: z.strictObject({ siteId, bookingId }),
      output: bookingOutput,
      annotations: annotations.read,
    },
    async ({ siteId: site, bookingId: id }) => answer(await getBooking(deps, principal, site, id)),
  );

  defineTool(
    server,
    ctx,
    "forge_list_booking_slots",
    {
      title: "List free booking times",
      description:
        "The times a service can be booked from one date to another, at most 42 days, each start with the employees free then; full lists arrival windows without a place left. The site's notice for visitors does not apply. Use it before forge_create_booking and before moving a booking. Needs the bookings scope.",
      input: z.strictObject({
        siteId,
        serviceId,
        employeeId: employeeId.optional(),
        from: slotsQuerySchema.shape.from.describe("The first date, such as 2030-01-07."),
        to: slotsQuerySchema.shape.to.describe("The last date, included."),
        movingBookingId: z
          .string()
          .optional()
          .describe("A booking you are about to move: its own time then counts as free."),
      }),
      output: z.looseObject({ days: z.array(z.looseObject({ date: z.string() })) }),
      annotations: annotations.read,
    },
    async ({ siteId: site, movingBookingId, ...query }) => {
      const { days } = await bookingSlots(deps, principal, site, {
        ...query,
        ...(movingBookingId !== undefined && { except: movingBookingId }),
      });
      const starts = days.reduce((sum, day) => sum + day.slots.length, 0);
      return { summary: `${starts} free times on ${days.length} days`, data: { days } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_create_booking",
    {
      title: "Book for a customer",
      description:
        "Books a service with an employee for a customer, confirmed at once. Give customerId, or customer with the details: a known e-mail address belongs to its customer, any other makes a new one. Take startsAt from forge_list_booking_slots: only other bookings and time off refuse a time (slot_taken), not the opening hours. On a live site the employee is e-mailed, and the customer when notify is true. Needs the bookings scope.",
      input: z.strictObject({
        siteId,
        serviceId,
        employeeId,
        startsAt: instant,
        customerId: customerId.optional(),
        customer: createBookingInputSchema.shape.customer.describe(
          "A customer without a customerId: { name, email?, phone? }.",
        ),
        address: createBookingInputSchema.shape.address.describe("Where a visit takes place."),
        comment: createBookingInputSchema.shape.comment,
        notify: z
          .boolean()
          .describe(
            "true e-mails the customer a confirmation. Ask when you do not know whether the business wants that. A confirmed booking gets the site's reminder either way.",
          ),
      }),
      output: bookingOutput,
      annotations: { ...annotations.create, openWorldHint: true },
    },
    async ({ siteId: site, ...input }) =>
      answer(await createBooking(deps, principal, site, input), "Created booking"),
  );

  defineTool(
    server,
    ctx,
    "forge_update_booking",
    {
      title: "Answer, move or cancel a booking",
      description:
        "Changes a booking's status, or moves it with startsAt, employeeId or both. A requested booking becomes confirmed, declined or cancelled; a confirmed one cancelled, completed or no_show; completed and no_show can go back to confirmed; declined and cancelled are final. On a live site the employee is e-mailed about a new time or a cancellation, and the customer when notify is true. Needs the bookings scope.",
      input: z.strictObject({
        siteId,
        bookingId,
        status: z.enum(bookingStatuses).optional(),
        startsAt: instant.optional().describe("The new start, from forge_list_booking_slots."),
        employeeId: employeeId.optional(),
        notify: z
          .boolean()
          .describe(
            "true e-mails the customer about the change. Ask when you do not know whether the business wants that.",
          ),
      }),
      output: bookingOutput,
      annotations: changesBooking,
    },
    async ({ siteId: site, bookingId: id, ...input }) =>
      answer(await updateBooking(deps, principal, site, id, input), "Updated booking"),
  );

  defineTool(
    server,
    ctx,
    "forge_list_time_off",
    {
      title: "List time off",
      description:
        "The time off that overlaps a period of at most a year, earliest first: of one employee, or of the whole business when employeeId is null. Needs the bookings scope.",
      input: z.strictObject({ siteId, from: instant, to: instant }),
      output: z.looseObject({ timeOff: z.array(z.looseObject({ id: z.string() })) }),
      annotations: annotations.read,
    },
    async ({ siteId: site, ...query }) => {
      const timeOff = await listBlocks(deps, principal, site, query);
      return { summary: `${timeOff.length} periods of time off`, data: { timeOff } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_add_time_off",
    {
      title: "Add time off",
      description:
        "Keeps an employee, or the whole business without employeeId, from being booked for a period. Bookings already in the period stay: find them with forge_list_bookings and move or cancel them. Needs the bookings scope.",
      input: z.strictObject({
        siteId,
        employeeId: employeeId.nullable().optional(),
        startsAt: instant,
        endsAt: instant,
        note: z.string().max(200).optional().describe("A note for the staff, such as Vacation."),
      }),
      output: z.looseObject({ timeOff: z.looseObject({ id: z.string() }) }),
      annotations: annotations.create,
    },
    async ({ siteId: site, ...input }) => {
      const timeOff = await createBlock(deps, principal, site, input);
      return {
        summary: `Added time off ${timeOff.id}, ${osloTime(timeOff.startsAt)} to ${osloTime(timeOff.endsAt)}.`,
        data: { timeOff },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_delete_time_off",
    {
      title: "Delete time off",
      description:
        "Deletes a period of time off, so its time can be booked again. Needs the bookings scope.",
      input: z.strictObject({
        siteId,
        timeOffId: z.string().describe("An id from forge_list_time_off."),
      }),
      output: z.looseObject({ deleted: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site, timeOffId }) => {
      await deleteBlock(deps, principal, site, timeOffId);
      return { summary: `Deleted time off ${timeOffId}.`, data: { deleted: timeOffId } };
    },
  );
}
