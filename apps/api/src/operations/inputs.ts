import { z } from "zod";

/** Input schemas the definitions share, with the descriptions agents read. */

export const siteId = z.string().describe("The site's id; the tool forge_list_sites lists them.");

export const submissionId = z.string().describe("The message's id; listMessages lists them.");

export const customerId = z.string().describe("The customer's id; listCustomers lists them.");

export const noteId = z.string().describe("The note's id, from the notes of getCustomer.");
