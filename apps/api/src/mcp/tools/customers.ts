import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  addNote,
  createCustomer,
  customerInputSchema,
  deleteCustomer,
  deleteNote,
  exportCustomers,
  getCustomer,
  listCustomerFields,
  listCustomers,
  listCustomersQuerySchema,
  listCustomerTags,
  noteInputSchema,
  updateCustomer,
  updateNote,
} from "../../services/bookings/customers";
import { customerId, paging, siteId, visitorText } from "../inputs";
import { annotations, defineTool, type ToolContext } from "../tool";

const noteId = z.string().describe("The note's id, from the timeline of forge_get_customer.");

const { q, tag, field, fieldValue } = listCustomersQuerySchema.shape;

/** The customer register of a site. */
export function registerCustomerTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal } = ctx;

  defineTool(
    server,
    ctx,
    "forge_list_customers",
    {
      title: "List customers",
      description: `The site's customers by name, each with contact details, tags, free fields, how many bookings they have and when the last one starts. ${visitorText} Needs the bookings scope.`,
      input: z.strictObject({
        siteId,
        q: q.describe("Text to find in names, e-mail addresses, phone numbers and field values."),
        tag: tag.describe("Only customers with this tag."),
        field: field.describe("Only customers with this field, a key of their fields."),
        fieldValue: fieldValue.describe("With field: only customers whose field has this value."),
        ...paging(200, 50),
      }),
      output: z.looseObject({
        customers: z.array(z.looseObject({ id: z.string() })),
        total: z.number(),
      }),
      annotations: annotations.read,
    },
    async ({ siteId: site, ...query }) => {
      const { items, total } = await listCustomers(deps, principal, site, query);
      return {
        summary: `${items.length} of ${total} customers`,
        data: { customers: items, total },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_get_customer",
    {
      title: "Get a customer",
      description: `One customer with their timeline, newest first: bookings, the staff's notes and the contact form messages sent from their e-mail address. ${visitorText} Needs the bookings scope.`,
      input: z.strictObject({ siteId, customerId }),
      output: z.looseObject({
        customer: z.looseObject({ id: z.string() }),
        timeline: z.array(z.looseObject({ kind: z.string() })),
      }),
      annotations: annotations.read,
    },
    async ({ siteId: site, customerId: id }) => {
      const { customer, timeline } = await getCustomer(deps, principal, site, id);
      return {
        summary: `Customer ${customer.id} with ${timeline.length} entries in the timeline.`,
        data: { customer, timeline },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_list_customer_labels",
    {
      title: "List customer tags and fields",
      description:
        "The tags and the free fields the site's customers have, most used first, with how many customers hold each and the values of each field. Reuse them instead of adding a new spelling. Needs the bookings scope.",
      input: z.strictObject({ siteId }),
      output: z.looseObject({
        tags: z.array(z.looseObject({ tag: z.string() })),
        fields: z.array(z.looseObject({ key: z.string() })),
      }),
      annotations: annotations.read,
    },
    async ({ siteId: site }) => {
      const tags = await listCustomerTags(deps, principal, site);
      const fields = await listCustomerFields(deps, principal, site);
      return {
        summary: `${tags.length} tags, ${fields.length} fields`,
        data: { tags, fields },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_save_customer",
    {
      title: "Add or change a customer",
      description:
        "Adds a customer (name is required), or with customerId changes the details sent: name, email, phone, tags and fields. tags and fields each replace all the customer has. Another customer with the e-mail address refuses it with conflict (email_taken) and details.customerId. Needs the bookings scope.",
      input: customerInputSchema.partial().extend({ siteId, customerId: customerId.optional() }),
      output: z.looseObject({ customer: z.looseObject({ id: z.string() }) }),
      annotations: annotations.create,
    },
    async ({ siteId: site, customerId: id, ...details }) => {
      const customer = id
        ? await updateCustomer(deps, principal, site, id, details)
        : await createCustomer(deps, principal, site, customerInputSchema.parse(details));
      return { summary: `Saved customer ${customer.id}.`, data: { customer } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_delete_customer",
    {
      title: "Delete a customer",
      description:
        "Deletes a customer for good with their bookings, upcoming ones included, their notes and the contact form messages from their e-mail address. Nobody is e-mailed: cancel upcoming bookings with forge_update_booking first when the customer should know. Needs the bookings scope, and sites:write when there are messages to delete.",
      input: z.strictObject({ siteId, customerId }),
      output: z.looseObject({ deleted: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site, customerId: id }) => {
      await deleteCustomer(deps, principal, site, id);
      return { summary: `Deleted customer ${id}.`, data: { deleted: id } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_export_customers",
    {
      title: "Export customers",
      description: `Every customer of the site as CSV, with contact details, tags, number of bookings and a column per free field. Use it only when the whole register is asked for; forge_list_customers finds some of them. The audit log records the export. ${visitorText} Needs the bookings scope.`,
      input: z.strictObject({ siteId }),
      annotations: annotations.read,
    },
    async ({ siteId: site }) => {
      const csv = await exportCustomers(deps, principal, site);
      return { summary: "The customers as CSV.", content: [{ type: "text", text: csv }] };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_save_customer_note",
    {
      title: "Add or change a customer note",
      description:
        "Adds a note about a customer for the staff, or with noteId replaces the text of one. A key changes its own notes, and with workspace:admin anyone's. The customer never sees notes. Needs the bookings scope.",
      input: z.strictObject({
        siteId,
        customerId,
        noteId: noteId.optional(),
        body: noteInputSchema.shape.body,
      }),
      output: z.looseObject({ note: z.looseObject({ id: z.string() }) }),
      annotations: annotations.create,
    },
    async ({ siteId: site, customerId: customer, noteId: id, body }) => {
      const note = id
        ? await updateNote(deps, principal, site, customer, id, { body })
        : await addNote(deps, principal, site, customer, { body });
      return { summary: `Saved note ${note.id}.`, data: { note } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_delete_customer_note",
    {
      title: "Delete a customer note",
      description:
        "Deletes a note about a customer. A key deletes its own notes, and with workspace:admin anyone's. Needs the bookings scope.",
      input: z.strictObject({ siteId, customerId, noteId }),
      output: z.looseObject({ deleted: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site, customerId: customer, noteId: id }) => {
      await deleteNote(deps, principal, site, customer, id);
      return { summary: `Deleted note ${id}.`, data: { deleted: id } };
    },
  );
}
