import { z } from "zod";

/**
 * Input schemas the definitions share. Their descriptions are part of every signature an agent
 * reads, so they say only what the name does not.
 */

export const siteId = z.string();

export const submissionId = z.string().describe("from listMessages");

export const customerId = z.string().describe("from listCustomers");

export const noteId = z.string().describe("from the notes of getCustomer");

export const snapshotId = z.string().describe("from listSnapshots");

export const domainId = z.string().describe("from listDomains");

export const userId = z.string().describe("from listMembers");

export const serviceId = z.string().describe("from getBookingSetup");

export const employeeId = z.string().describe("from getBookingSetup");

export const sectionProps = z.record(z.string(), z.unknown());

/** `limit` and `offset` of a function that lists. */
export const paging = (max: number, standard: number) => ({
  limit: z.number().int().min(1).max(max).default(standard),
  offset: z.number().int().min(0).default(0),
});
