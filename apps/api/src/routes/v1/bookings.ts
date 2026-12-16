import { Hono } from "hono";
import type { AppEnv } from "../../env";
import {
  type CreateBlockInput,
  createBlock,
  deleteBlock,
  type ListBlocksQuery,
  listBlocks,
} from "../../services/bookings/blocks";
import {
  bookingSlots,
  type CreateBookingInput,
  createBooking,
  getBooking,
  type ListBookingsQuery,
  listBookings,
  type SlotsQuery,
  type UpdateBookingInput,
  updateBooking,
} from "../../services/bookings/bookings";
import {
  addNote,
  type CustomerInput,
  createCustomer,
  deleteCustomer,
  deleteNote,
  exportCustomers,
  getCustomer,
  type ListCustomersQuery,
  listCustomerFields,
  listCustomers,
  listCustomerTags,
  type NoteInput,
  updateCustomer,
  updateNote,
} from "../../services/bookings/customers";
import {
  createEmployee,
  createService,
  deleteEmployee,
  deleteService,
  type EmployeeInput,
  getBookingSetup,
  type ServiceInput,
  type UpdateBookingSettingsInput,
  updateBookingSettings,
  updateEmployee,
  updateService,
} from "../../services/bookings/setup";
import type { ServiceDeps } from "../../services/deps";
import { readJson } from "./http";

/** Booking setup, the calendar of bookings and time off, and the customer register. */
export function bookingRoutes(deps: ServiceDeps) {
  const site = "/sites/:siteId";
  return new Hono<AppEnv>()
    .get(`${site}/booking-setup`, async (c) =>
      c.json(await getBookingSetup(deps, c.get("principal"), c.req.param("siteId"))),
    )
    .patch(`${site}/booking-setup`, async (c) =>
      c.json({
        settings: await updateBookingSettings(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          (await readJson(c)) as UpdateBookingSettingsInput,
        ),
      }),
    )
    .post(`${site}/booking-services`, async (c) => {
      const service = await createService(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        (await readJson(c)) as ServiceInput,
      );
      return c.json({ service }, 201);
    })
    .patch(`${site}/booking-services/:serviceId`, async (c) =>
      c.json({
        service: await updateService(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.param("serviceId"),
          (await readJson(c)) as Partial<ServiceInput>,
        ),
      }),
    )
    .delete(`${site}/booking-services/:serviceId`, async (c) => {
      await deleteService(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        c.req.param("serviceId"),
      );
      return c.body(null, 204);
    })
    .post(`${site}/booking-employees`, async (c) => {
      const employee = await createEmployee(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        (await readJson(c)) as EmployeeInput,
      );
      return c.json({ employee }, 201);
    })
    .patch(`${site}/booking-employees/:employeeId`, async (c) =>
      c.json({
        employee: await updateEmployee(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.param("employeeId"),
          (await readJson(c)) as Partial<EmployeeInput>,
        ),
      }),
    )
    .delete(`${site}/booking-employees/:employeeId`, async (c) => {
      await deleteEmployee(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        c.req.param("employeeId"),
      );
      return c.body(null, 204);
    })
    .get(`${site}/booking-blocks`, async (c) =>
      c.json({
        blocks: await listBlocks(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.query() as ListBlocksQuery,
        ),
      }),
    )
    .post(`${site}/booking-blocks`, async (c) => {
      const block = await createBlock(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        (await readJson(c)) as CreateBlockInput,
      );
      return c.json({ block }, 201);
    })
    .delete(`${site}/booking-blocks/:blockId`, async (c) => {
      await deleteBlock(deps, c.get("principal"), c.req.param("siteId"), c.req.param("blockId"));
      return c.body(null, 204);
    })
    .get(`${site}/booking-slots`, async (c) =>
      c.json(
        await bookingSlots(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.query() as SlotsQuery,
        ),
      ),
    )
    .get(`${site}/bookings`, async (c) =>
      c.json(
        await listBookings(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.query() as ListBookingsQuery,
        ),
      ),
    )
    .post(`${site}/bookings`, async (c) => {
      const booking = await createBooking(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        (await readJson(c)) as CreateBookingInput,
      );
      return c.json({ booking }, 201);
    })
    .get(`${site}/bookings/:bookingId`, async (c) =>
      c.json({
        booking: await getBooking(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.param("bookingId"),
        ),
      }),
    )
    .patch(`${site}/bookings/:bookingId`, async (c) =>
      c.json({
        booking: await updateBooking(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.param("bookingId"),
          (await readJson(c)) as UpdateBookingInput,
        ),
      }),
    )
    .get(`${site}/customers`, async (c) =>
      c.json(
        await listCustomers(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.query() as ListCustomersQuery,
        ),
      ),
    )
    .get(`${site}/customers/export`, async (c) => {
      const csv = await exportCustomers(deps, c.get("principal"), c.req.param("siteId"));
      return c.body(csv, 200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="customers.csv"',
        "Cache-Control": "no-store",
      });
    })
    .get(`${site}/customers/tags`, async (c) =>
      c.json({ tags: await listCustomerTags(deps, c.get("principal"), c.req.param("siteId")) }),
    )
    .get(`${site}/customers/fields`, async (c) =>
      c.json({
        fields: await listCustomerFields(deps, c.get("principal"), c.req.param("siteId")),
      }),
    )
    .post(`${site}/customers`, async (c) => {
      const customer = await createCustomer(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        (await readJson(c)) as CustomerInput,
      );
      return c.json({ customer }, 201);
    })
    .get(`${site}/customers/:customerId`, async (c) =>
      c.json(
        await getCustomer(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.param("customerId"),
        ),
      ),
    )
    .patch(`${site}/customers/:customerId`, async (c) =>
      c.json({
        customer: await updateCustomer(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.param("customerId"),
          (await readJson(c)) as Partial<CustomerInput>,
        ),
      }),
    )
    .delete(`${site}/customers/:customerId`, async (c) => {
      await deleteCustomer(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        c.req.param("customerId"),
      );
      return c.body(null, 204);
    })
    .post(`${site}/customers/:customerId/notes`, async (c) => {
      const note = await addNote(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        c.req.param("customerId"),
        (await readJson(c)) as NoteInput,
      );
      return c.json({ note }, 201);
    })
    .patch(`${site}/customers/:customerId/notes/:noteId`, async (c) =>
      c.json({
        note: await updateNote(
          deps,
          c.get("principal"),
          c.req.param("siteId"),
          c.req.param("customerId"),
          c.req.param("noteId"),
          (await readJson(c)) as NoteInput,
        ),
      }),
    )
    .delete(`${site}/customers/:customerId/notes/:noteId`, async (c) => {
      await deleteNote(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        c.req.param("customerId"),
        c.req.param("noteId"),
      );
      return c.body(null, 204);
    });
}
