import { z } from "zod";
import type { BookingSettingsView } from "../services/bookings/common";
import {
  createEmployee,
  createService,
  deleteEmployee,
  deleteService,
  type EmployeeView,
  employeeInputSchema,
  getBookingSetup,
  type ServiceView,
  serviceInputSchema,
  updateBookingSettings,
  updateBookingSettingsInputSchema,
  updateEmployee,
  updateService,
} from "../services/bookings/setup";
import { employeeId, serviceId, siteId } from "./inputs";
import { operation, removal } from "./operation";

const services = "/sites/:siteId/booking-services" as const;
const employees = "/sites/:siteId/booking-employees" as const;

const { shape: rules } = updateBookingSettingsInputSchema;

const serviceFields = z.strictObject({
  ...serviceInputSchema.shape,
  arrivalWindowCapacity: serviceInputSchema.shape.arrivalWindowCapacity.describe(
    "visits per employee in an arrival window of durationMinutes; null for appointments",
  ),
  price: serviceInputSchema.shape.price.describe("free text"),
  confirmation: serviceInputSchema.shape.confirmation.describe("manual: staff answer a request"),
});

const employeeFields = z.strictObject({
  ...employeeInputSchema.shape,
  email: employeeInputSchema.shape.email.describe("gets their bookings by e-mail"),
  hours: employeeInputSchema.shape.hours.describe("null follows the site's booking hours"),
  serviceIds: employeeInputSchema.shape.serviceIds.describe("every service they do"),
});

const service: ServiceView = {
  id: "6a7b8c9d-0e1f-4a2b-8c3d-4e5f60718293",
  name: "Dameklipp",
  description: "Vask og føn er med.",
  durationMinutes: 60,
  arrivalWindowCapacity: 1,
  bufferMinutes: 0,
  price: "kr 650",
  confirmation: "automatic",
  active: true,
  position: 0,
};

const employee: EmployeeView = {
  id: "7b8c9d0e-1f2a-4b3c-9d4e-5f6071829304",
  name: "Lene Haugland",
  title: "Frisør",
  email: "lene@example.com",
  hours: null,
  active: true,
  position: 0,
  serviceIds: [service.id],
};

const settings: BookingSettingsView = {
  enabled: false,
  slotIntervalMinutes: 15,
  minNoticeMinutes: 120,
  horizonDays: 60,
  cancelNoticeHours: 24,
  reminderHours: 24,
  feedbackEnabled: true,
  feedbackDelayHours: 24,
  feedbackAutoPublish: false,
  notifyEmail: "post@example.com",
  hours: null,
};

/** What a site's booking section offers: the rules, the services and who does them. */
export const bookingSetupOperations = [
  operation({
    name: "getBookingSetup",
    route: "GET /sites/:siteId/booking-setup",
    agents: "read",
    description:
      "The booking rules, services and employees of a site. hours are null when they follow the published opening hours (settings) or the site's booking hours (an employee). hasBookingPage tells whether the published site has a page with a booking section, where the links in booking e-mails lead. Bookings that ended after feedbackSince are asked about by themselves; for an earlier one use askForFeedback. Needs sites:read.",
    input: z.strictObject({ siteId }),
    run: ({ deps, principal }, input) => getBookingSetup(deps, principal, input.siteId),
    example: {
      settings,
      services: [service],
      employees: [employee],
      hasBookingPage: true,
      feedbackSince: "2030-01-05T09:00:00.000Z",
    },
  }),
  operation({
    name: "updateBookingSettings",
    route: "PATCH /sites/:siteId/booking-setup",
    agents: "confirm",
    module: "booking",
    description:
      "Changes the booking rules sent. Visitors can book once the site is live and enabled is true. With feedbackEnabled, customers are e-mailed after the bookings that end from then on and asked for a rating and a comment; without hasBookingPage in getBookingSetup none is sent. Needs sites:write.",
    input: z.strictObject({
      siteId,
      ...rules,
      reminderHours: rules.reminderHours.describe("before a booking; 0 sends none"),
      feedbackDelayHours: rules.feedbackDelayHours.describe("after the end of a booking"),
      feedbackAutoPublish: rules.feedbackAutoPublish.describe(
        "comments show on the site without waiting for updateFeedback",
      ),
      notifyEmail: rules.notifyEmail.describe("hears of every booking"),
      hours: rules.hours.describe("null follows the published opening hours"),
    }),
    run: async ({ deps, principal }, { siteId: site, ...input }) => ({
      settings: await updateBookingSettings(deps, principal, site, input),
    }),
    example: { settings },
  }),
  operation({
    name: "createBookingService",
    route: `POST ${services}`,
    agents: "write",
    module: "booking",
    status: 201,
    description: "Adds something customers can book. Needs sites:write.",
    input: z.strictObject({ siteId, ...serviceFields.shape }),
    run: async ({ deps, principal }, { siteId: site, ...input }) => ({
      service: await createService(deps, principal, site, input),
    }),
    example: { service },
  }),
  operation({
    name: "updateBookingService",
    route: `PATCH ${services}/:serviceId`,
    agents: "write",
    module: "booking",
    description: "Changes the fields sent of a booking service. Needs sites:write.",
    input: z.strictObject({ siteId, serviceId, ...serviceFields.partial().shape }),
    run: async ({ deps, principal }, { siteId: site, serviceId: id, ...input }) => ({
      service: await updateService(deps, principal, site, id, input),
    }),
    example: { service },
  }),
  removal({
    name: "deleteBookingService",
    route: `DELETE ${services}/:serviceId`,
    description:
      "Deletes a booking service. Refused with has_bookings while upcoming bookings use it: set active to false instead. Needs sites:write.",
    input: z.strictObject({ siteId, serviceId }),
    run: ({ deps, principal }, input) =>
      deleteService(deps, principal, input.siteId, input.serviceId),
  }),
  operation({
    name: "createBookingEmployee",
    route: `POST ${employees}`,
    agents: "write",
    module: "booking",
    status: 201,
    description: "Adds a person customers can book. Needs sites:write.",
    input: z.strictObject({ siteId, ...employeeFields.shape }),
    run: async ({ deps, principal }, { siteId: site, ...input }) => ({
      employee: await createEmployee(deps, principal, site, input),
    }),
    example: { employee },
  }),
  operation({
    name: "updateBookingEmployee",
    route: `PATCH ${employees}/:employeeId`,
    agents: "write",
    module: "booking",
    description: "Changes the fields sent of a booking employee. Needs sites:write.",
    input: z.strictObject({ siteId, employeeId, ...employeeFields.partial().shape }),
    run: async ({ deps, principal }, { siteId: site, employeeId: id, ...input }) => ({
      employee: await updateEmployee(deps, principal, site, id, input),
    }),
    example: { employee },
  }),
  removal({
    name: "deleteBookingEmployee",
    route: `DELETE ${employees}/:employeeId`,
    description:
      "Deletes a booking employee. Refused with has_bookings while they have upcoming bookings: set active to false instead. Needs sites:write.",
    input: z.strictObject({ siteId, employeeId }),
    run: ({ deps, principal }, input) =>
      deleteEmployee(deps, principal, input.siteId, input.employeeId),
  }),
];
