import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  createEmployee,
  createService,
  deleteEmployee,
  deleteService,
  employeeInputSchema,
  getBookingSetup,
  serviceInputSchema,
  updateBookingSettings,
  updateBookingSettingsInputSchema,
  updateEmployee,
  updateService,
} from "../../services/bookings/setup";
import { siteId } from "../inputs";
import { annotations, defineTool, type ToolContext } from "../tool";

const setupOutput = z.looseObject({
  settings: z.looseObject({}),
  services: z.array(z.looseObject({ id: z.string() })),
  employees: z.array(z.looseObject({ id: z.string() })),
});

/**
 * Booking setup for agents: the rules, services and employees a site's booking section
 * offers. Bookings and customers stay with the business in the Studio.
 */
export function registerBookingTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal } = ctx;

  defineTool(
    server,
    ctx,
    "forge_get_booking_setup",
    {
      title: "Get the booking setup",
      description:
        "The site's booking rules (enabled, slot interval, notice, horizon, cancellation notice, reminder, booking hours), its services and its employees with the services each does. Needs sites:read.",
      input: z.strictObject({ siteId }),
      output: setupOutput,
      annotations: annotations.read,
    },
    async ({ siteId: site }) => {
      const setup = await getBookingSetup(deps, principal, site);
      return {
        summary: `${setup.services.length} services, ${setup.employees.length} employees; booking ${setup.settings.enabled ? "on" : "off"}`,
        data: setup,
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_update_booking_settings",
    {
      title: "Change the booking rules",
      description:
        "Changes the fields sent: enabled (visitors book once the site is claimed and this is on), slotIntervalMinutes, minNoticeMinutes, horizonDays, cancelNoticeHours, reminderHours (0: none), notifyEmail and hours (opening hours as in the business details; null uses the published opening hours). Needs sites:write.",
      input: updateBookingSettingsInputSchema.extend({ siteId }),
      output: z.looseObject({ settings: z.looseObject({}) }),
      annotations: annotations.update,
    },
    async ({ siteId: site, ...settings }) => {
      const saved = await updateBookingSettings(deps, principal, site, settings);
      return { summary: `Booking ${saved.enabled ? "on" : "off"}`, data: { settings: saved } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_save_booking_service",
    {
      title: "Add or change a booking service",
      description:
        "Something customers book: name, durationMinutes, and optionally description, bufferMinutes, price (free text), confirmation (automatic or manual), active and position. Set arrivalWindowCapacity (1–50 places per employee) to offer an arrival range of durationMinutes instead of an appointment, or null for appointments. With serviceId it changes that service. Needs sites:write.",
      input: serviceInputSchema.partial().extend({ siteId, serviceId: z.string().optional() }),
      output: z.looseObject({ service: z.looseObject({ id: z.string() }) }),
      annotations: annotations.create,
    },
    async ({ siteId: site, serviceId, ...fields }) => {
      const service = serviceId
        ? await updateService(deps, principal, site, serviceId, fields)
        : await createService(deps, principal, site, serviceInputSchema.parse(fields));
      return { summary: `Saved service ${service.name}`, data: { service } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_delete_booking_service",
    {
      title: "Delete a booking service",
      description:
        "Deletes a service. Upcoming bookings refuse it with conflict (has_bookings); set active to false instead. Needs sites:write.",
      input: z.strictObject({ siteId, serviceId: z.string() }),
      output: z.looseObject({ deleted: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site, serviceId }) => {
      await deleteService(deps, principal, site, serviceId);
      return { summary: `Deleted service ${serviceId}.`, data: { deleted: serviceId } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_save_booking_employee",
    {
      title: "Add or change a booking employee",
      description:
        "A person customers book: name, serviceIds (the services they do), and optionally title, email (gets their bookings by e-mail), hours (their own; null follows the site's booking hours), active and position. With employeeId it changes that employee. Needs sites:write.",
      input: employeeInputSchema.partial().extend({ siteId, employeeId: z.string().optional() }),
      output: z.looseObject({ employee: z.looseObject({ id: z.string() }) }),
      annotations: annotations.create,
    },
    async ({ siteId: site, employeeId, ...fields }) => {
      const employee = employeeId
        ? await updateEmployee(deps, principal, site, employeeId, fields)
        : await createEmployee(deps, principal, site, employeeInputSchema.parse(fields));
      return { summary: `Saved employee ${employee.name}`, data: { employee } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_delete_booking_employee",
    {
      title: "Delete a booking employee",
      description:
        "Deletes an employee. Upcoming bookings refuse it with conflict (has_bookings); set active to false instead. Needs sites:write.",
      input: z.strictObject({ siteId, employeeId: z.string() }),
      output: z.looseObject({ deleted: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site, employeeId }) => {
      await deleteEmployee(deps, principal, site, employeeId);
      return { summary: `Deleted employee ${employeeId}.`, data: { deleted: employeeId } };
    },
  );
}
