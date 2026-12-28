import { z } from "zod";
import {
  addNote,
  type CustomerView,
  createCustomer,
  customerFilterSchema,
  customerInputSchema,
  deleteCustomer,
  deleteNote,
  exportCustomers,
  getCustomer,
  listCustomerFields,
  listCustomers,
  listCustomersQuerySchema,
  listCustomerTags,
  type NoteView,
  noteInputSchema,
  updateCustomer,
  updateNote,
} from "../services/bookings/customers";
import { customerId, noteId, paging, siteId } from "./inputs";
import { operation, removal } from "./operation";

const customers = "/sites/:siteId/customers" as const;

const customer: CustomerView = {
  id: "5d0c9a34-6f0b-4b52-8a51-8f6f0f0f9d21",
  name: "Kari Nordmann",
  email: "kari@example.com",
  phone: "+47 900 00 000",
  tags: ["VIP"],
  fields: { Plan: "Pluss" },
  followUp: { date: "2030-01-09", note: "Offer a new time" },
  createdAt: "2030-01-02T10:00:00.000Z",
  updatedAt: "2030-01-02T10:00:00.000Z",
};

const note: NoteView = {
  id: "c2f6f1f2-0d53-4a34-9b0f-2f4f6f6b8e02",
  body: "Prefers mornings.",
  author: { id: "user:71f5…", name: "Ola Hansen" },
  createdAt: "2030-01-03T09:00:00.000Z",
  updatedAt: "2030-01-03T09:00:00.000Z",
};

const { q, tag, field, fieldValue, followUp, noBookingSince } = customerFilterSchema.shape;

/** The inputs that choose customers, for the list and the export. */
const filter = {
  q: q.describe("text in names, e-mail addresses, phone numbers and field values"),
  tag,
  field: field.describe("a key of fields the customer has"),
  fieldValue: fieldValue.describe("with field: its value"),
  followUp: followUp.describe(
    "only customers to follow up: due today or earlier in Norwegian time, or any day",
  ),
  noBookingSince: noBookingSince.describe(
    "only customers who have booked, but nothing from this ISO date on; declined and cancelled bookings do not count",
  ),
};

/**
 * The customer register of a site. The route of the export, which answers a file, is in
 * `routes/v1/customer-export.ts`.
 */
export const customerOperations = [
  operation({
    name: "listCustomers",
    route: `GET ${customers}`,
    agents: "read",
    description:
      "The site's customers with how many bookings each has. nextBooking is the earliest requested or confirmed one that has not ended, lastBooking the latest that has started, whatever its status. followUp is the day staff mean to get back to the customer and about what, null without one. email and phone are null when not known. Needs bookings.",
    input: z.strictObject({
      siteId,
      ...filter,
      order: listCustomersQuerySchema.shape.order.describe(
        "booking: the soonest nextBooking first, then the latest lastBooking. With followUp, its day comes before either",
      ),
      ...paging(200, 50),
    }),
    run: ({ deps, principal }, { siteId: site, ...query }) =>
      listCustomers(deps, principal, site, query),
    example: {
      items: [
        {
          ...customer,
          bookings: 3,
          lastBookingAt: "2030-01-07T08:00:00.000Z",
          nextBooking: {
            id: "8c9d0e1f-2a3b-4c4d-8e5f-607182930415",
            status: "confirmed",
            startsAt: "2030-01-07T08:00:00.000Z",
            endsAt: "2030-01-07T09:00:00.000Z",
            arrivalWindow: false,
            serviceName: "Dameklipp",
          },
          lastBooking: null,
        },
      ],
      total: 1,
    },
  }),
  // Before getCustomer, whose route matches their addresses too.
  operation({
    name: "listCustomerTags",
    route: `GET ${customers}/tags`,
    agents: "read",
    description:
      "The tags the site's customers have, most used first, with how many customers hold each. Reuse them instead of adding a new spelling. Needs bookings.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => ({
      tags: await listCustomerTags(deps, principal, input.siteId),
    }),
    example: { tags: [{ tag: "VIP", customers: 12 }] },
  }),
  operation({
    name: "listCustomerFields",
    route: `GET ${customers}/fields`,
    agents: "read",
    description:
      "The keys of the free fields the site's customers have, most used first, with how many customers hold each and its most used values. Needs bookings.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => ({
      fields: await listCustomerFields(deps, principal, input.siteId),
    }),
    example: {
      fields: [{ key: "Plan", customers: 8, values: [{ value: "Pluss", customers: 5 }] }],
    },
  }),
  operation({
    name: "getCustomer",
    route: `GET ${customers}/:customerId`,
    agents: "read",
    description:
      "One customer with their history: the staff's notes and a timeline, newest first. The timeline has their bookings, the notes, and the start of the contact form messages sent from their address under that name. Needs bookings.",
    input: z.strictObject({ siteId, customerId }),
    run: ({ deps, principal }, input) =>
      getCustomer(deps, principal, input.siteId, input.customerId),
    example: {
      customer,
      notes: [note],
      timeline: [
        { kind: "note", at: note.createdAt, note },
        {
          kind: "message",
          at: "2030-01-02T09:00:00.000Z",
          message: {
            id: "0b8e6f0e-5a53-4c0e-9a53-0f6f3c1b7c11",
            pagePath: "/kontakt",
            status: "read",
            excerpt: "Har dere ledig time?",
          },
        },
      ],
    },
  }),
  operation({
    name: "createCustomer",
    route: `POST ${customers}`,
    agents: "write",
    module: "customers",
    description:
      "Adds a customer. Another customer with the e-mail address refuses it with conflict (email_taken) and details.customerId. Needs bookings.",
    input: z.strictObject({ siteId, ...customerInputSchema.shape }),
    status: 201,
    run: async ({ deps, principal }, { siteId: site, ...input }) => ({
      customer: await createCustomer(deps, principal, site, input),
    }),
    example: { customer },
  }),
  operation({
    name: "updateCustomer",
    route: `PATCH ${customers}/:customerId`,
    agents: "write",
    module: "customers",
    description:
      "Changes the details sent. tags and fields each replace all the customer has, so send the ones to keep too. followUp replaces the day and the note, and null marks it done. Needs bookings.",
    input: z.strictObject({ siteId, customerId, ...customerInputSchema.partial().shape }),
    run: async ({ deps, principal }, { siteId: site, customerId: id, ...input }) => ({
      customer: await updateCustomer(deps, principal, site, id, input),
    }),
    example: { customer },
  }),
  removal({
    name: "deleteCustomer",
    route: `DELETE ${customers}/:customerId`,
    description:
      "Deletes a customer for good with their bookings, upcoming ones included, their notes and the contact form messages from their e-mail address. Nobody is e-mailed: cancel upcoming bookings first when the customer should know. Needs bookings, and sites:write when there are messages.",
    input: z.strictObject({ siteId, customerId }),
    run: ({ deps, principal }, input) =>
      deleteCustomer(deps, principal, input.siteId, input.customerId),
  }),
  operation({
    name: "addCustomerNote",
    route: `POST ${customers}/:customerId/notes`,
    agents: "write",
    module: "customers",
    description:
      "Adds a note about a customer for the staff. The customer never sees notes. Needs bookings.",
    input: z.strictObject({ siteId, customerId, body: noteInputSchema.shape.body }),
    status: 201,
    run: async ({ deps, principal }, { siteId: site, customerId: id, ...input }) => ({
      note: await addNote(deps, principal, site, id, input),
    }),
    example: { note },
  }),
  operation({
    name: "updateCustomerNote",
    route: `PATCH ${customers}/:customerId/notes/:noteId`,
    agents: "write",
    module: "customers",
    description:
      "Replaces the text of a note. A key changes its own notes, and with workspace:admin anyone's. Needs bookings.",
    input: z.strictObject({ siteId, customerId, noteId, body: noteInputSchema.shape.body }),
    run: async ({ deps, principal }, { siteId: site, customerId: id, noteId: of, ...input }) => ({
      note: await updateNote(deps, principal, site, id, of, input),
    }),
    example: { note },
  }),
  removal({
    name: "deleteCustomerNote",
    route: `DELETE ${customers}/:customerId/notes/:noteId`,
    description:
      "Deletes a note about a customer. A key deletes its own notes, and with workspace:admin anyone's. Needs bookings.",
    input: z.strictObject({ siteId, customerId, noteId }),
    run: ({ deps, principal }, input) =>
      deleteNote(deps, principal, input.siteId, input.customerId, input.noteId),
  }),
  operation({
    name: "exportCustomers",
    route: null,
    agents: "confirm",
    module: null,
    description:
      "The customers that match the filter as CSV, by name, with contact details, tags, number of bookings, follow-up and a column per free field; every customer of the site without a filter. The audit log records it. Only when a file is asked for; listCustomers finds and shows customers. Needs bookings.",
    input: z.strictObject({ siteId, ...filter }),
    run: async ({ deps, principal }, { siteId: site, ...query }) => ({
      csv: await exportCustomers(deps, principal, site, query),
    }),
    example: { csv: "name,email,phone" },
  }),
];
