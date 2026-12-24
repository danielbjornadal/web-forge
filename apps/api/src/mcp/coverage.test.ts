import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { pino } from "pino";
import { expect, it } from "vitest";
import { allScopes, keyPrincipal, testAuth, testServices } from "../../test/support";
import { v1Routes } from "../routes/v1";
import { createForgeMcpServer } from "./server";

/** Why a route has no tool. */
const person = "acts on the account of the person signed in to the Studio";
const readApi = "the read API of outside frontends; forge_get_snapshot answers the same content";

/**
 * The tools that do what each `/v1` route does, or why it has none. A new route is added here
 * with its tool, so that agents can do what people can do in the Studio.
 */
const toolsOf: Record<string, string[] | string> = {
  "GET /me": person,
  "POST /claims/lookup": person,
  "POST /claims/redeem": person,
  "POST /invites/lookup": person,
  "POST /invites/accept": person,
  "GET /status": "for uptime monitors, without a key",
  "GET /preview/document": "for the renderer, with a preview token",
  "GET /screenshots/:id/:file": "the address forge_screenshot_page answers with link",
  "GET /content/sites/:siteId": readApi,
  "GET /content/sites/:siteId/collections/:slug": readApi,

  "GET /attention": ["forge_list_attention"],
  "GET /sites": ["forge_list_sites"],
  "POST /sites": ["forge_create_site"],
  "GET /sites/:siteId": ["forge_get_site"],
  "PATCH /sites/:siteId/settings": ["forge_update_site_settings"],
  "DELETE /sites/:siteId": ["forge_delete_site"],
  "POST /sites/:siteId/archive": ["forge_archive_site"],
  "POST /sites/:siteId/restore": ["forge_restore_site"],
  "POST /sites/:siteId/live": ["forge_set_site_live"],
  "DELETE /sites/:siteId/live": ["forge_set_site_live"],
  "GET /sites/:siteId/thumbnail": ["forge_screenshot_page"],
  "GET /sites/:siteId/draft": ["forge_get_site", "forge_get_page", "forge_validate_site"],
  "POST /sites/:siteId/publish": ["forge_publish_site"],
  "GET /sites/:siteId/snapshots": ["forge_list_snapshots"],
  "GET /sites/:siteId/snapshots/:snapshotId": ["forge_get_snapshot"],
  "POST /sites/:siteId/rollback": ["forge_rollback_site"],
  "POST /sites/:siteId/preview-links": ["forge_create_preview_link"],

  "GET /sites/:siteId/pages": ["forge_get_site"],
  "POST /sites/:siteId/pages": ["forge_create_page"],
  "POST /sites/:siteId/pages/reorder": ["forge_reorder_pages"],
  "GET /sites/:siteId/pages/:pageId": ["forge_get_page"],
  "PATCH /sites/:siteId/pages/:pageId": ["forge_update_page", "forge_set_page_sections"],
  "DELETE /sites/:siteId/pages/:pageId": ["forge_delete_page"],
  "POST /sites/:siteId/pages/:pageId/sections": ["forge_add_section"],
  "PATCH /sites/:siteId/pages/:pageId/sections/:sectionId": ["forge_update_section"],
  "POST /sites/:siteId/pages/:pageId/sections/:sectionId/move": ["forge_move_section"],
  "POST /sites/:siteId/pages/:pageId/sections/:sectionId/duplicate": ["forge_duplicate_section"],
  "DELETE /sites/:siteId/pages/:pageId/sections/:sectionId": ["forge_remove_section"],

  "GET /sites/:siteId/collections": ["forge_list_collections"],
  "POST /sites/:siteId/collections": ["forge_create_collection"],
  "GET /sites/:siteId/collections/:collectionId": ["forge_list_collections"],
  "PATCH /sites/:siteId/collections/:collectionId": ["forge_update_collection"],
  "DELETE /sites/:siteId/collections/:collectionId": ["forge_delete_collection"],
  "GET /sites/:siteId/collections/:collectionId/items": ["forge_list_items"],
  "POST /sites/:siteId/collections/:collectionId/items": ["forge_create_item"],
  "POST /sites/:siteId/collections/:collectionId/items/reorder": ["forge_reorder_items"],
  "PATCH /sites/:siteId/collections/:collectionId/items/:itemId": ["forge_update_item"],
  "DELETE /sites/:siteId/collections/:collectionId/items/:itemId": ["forge_delete_item"],

  "GET /sites/:siteId/custom-sections": ["forge_list_custom_sections"],
  "GET /sites/:siteId/custom-sections/:slug": ["forge_get_custom_section"],
  "PUT /sites/:siteId/custom-sections/:slug": ["forge_save_custom_section"],
  "DELETE /sites/:siteId/custom-sections/:slug": ["forge_delete_custom_section"],
  "GET /sites/:siteId/data-sources": ["forge_list_data_sources"],
  "GET /sites/:siteId/data-sources/:slug": ["forge_get_data_source"],
  "PUT /sites/:siteId/data-sources/:slug": ["forge_save_data_source"],
  "POST /sites/:siteId/data-sources/:slug/refresh": ["forge_refresh_data_source"],
  "DELETE /sites/:siteId/data-sources/:slug": ["forge_delete_data_source"],
  "GET /sites/:siteId/translations": ["forge_get_translations"],
  "PATCH /sites/:siteId/translations": ["forge_set_translations"],

  "GET /sites/:siteId/media": ["forge_list_media"],
  "POST /sites/:siteId/media": ["forge_upload_media"],
  "POST /sites/:siteId/media/import": ["forge_import_media"],
  "GET /sites/:siteId/media/:mediaId": ["forge_get_media"],
  "PATCH /sites/:siteId/media/:mediaId": ["forge_update_media"],
  "DELETE /sites/:siteId/media/:mediaId": ["forge_delete_media"],
  "GET /sites/:siteId/media/:mediaId/content": ["forge_get_media"],

  "GET /sites/:siteId/domains": ["forge_list_domains"],
  "POST /sites/:siteId/domains": ["forge_add_domain"],
  "POST /sites/:siteId/domains/:domainId/refresh": ["forge_check_domain"],
  "POST /sites/:siteId/domains/:domainId/primary": ["forge_set_primary_domain"],
  "DELETE /sites/:siteId/domains/:domainId/primary": ["forge_set_primary_domain"],
  "DELETE /sites/:siteId/domains/:domainId": ["forge_remove_domain"],

  "GET /sites/:siteId/members": ["forge_list_members"],
  "PATCH /sites/:siteId/members/:userId": ["forge_update_member_roles"],
  "DELETE /sites/:siteId/members/:userId": ["forge_remove_member"],
  "POST /sites/:siteId/invites": ["forge_invite_member"],
  "DELETE /sites/:siteId/invites/:inviteId": ["forge_revoke_invite"],
  "GET /sites/:siteId/claim-links": ["forge_list_claim_links"],
  "POST /sites/:siteId/claim-links": ["forge_create_claim_link"],
  "DELETE /sites/:siteId/claim-links": ["forge_revoke_claim_links"],

  "GET /sites/:siteId/form-submissions": ["forge_list_messages"],
  "GET /sites/:siteId/form-submissions/:submissionId": ["forge_get_message"],
  "PATCH /sites/:siteId/form-submissions/:submissionId": ["forge_update_message"],
  "DELETE /sites/:siteId/form-submissions/:submissionId": ["forge_delete_message"],

  "GET /sites/:siteId/booking-setup": ["forge_get_booking_setup"],
  "PATCH /sites/:siteId/booking-setup": ["forge_update_booking_settings"],
  "POST /sites/:siteId/booking-services": ["forge_save_booking_service"],
  "PATCH /sites/:siteId/booking-services/:serviceId": ["forge_save_booking_service"],
  "DELETE /sites/:siteId/booking-services/:serviceId": ["forge_delete_booking_service"],
  "POST /sites/:siteId/booking-employees": ["forge_save_booking_employee"],
  "PATCH /sites/:siteId/booking-employees/:employeeId": ["forge_save_booking_employee"],
  "DELETE /sites/:siteId/booking-employees/:employeeId": ["forge_delete_booking_employee"],
  "GET /sites/:siteId/booking-blocks": ["forge_list_time_off"],
  "POST /sites/:siteId/booking-blocks": ["forge_add_time_off"],
  "DELETE /sites/:siteId/booking-blocks/:blockId": ["forge_delete_time_off"],
  "GET /sites/:siteId/booking-slots": ["forge_list_booking_slots"],
  "GET /sites/:siteId/bookings": ["forge_list_bookings"],
  "POST /sites/:siteId/bookings": ["forge_create_booking"],
  "GET /sites/:siteId/bookings/:bookingId": ["forge_get_booking"],
  "PATCH /sites/:siteId/bookings/:bookingId": ["forge_update_booking"],

  "GET /sites/:siteId/customers": ["forge_list_customers"],
  "GET /sites/:siteId/customers/export": ["forge_export_customers"],
  "GET /sites/:siteId/customers/tags": ["forge_list_customer_labels"],
  "GET /sites/:siteId/customers/fields": ["forge_list_customer_labels"],
  "POST /sites/:siteId/customers": ["forge_save_customer"],
  "GET /sites/:siteId/customers/:customerId": ["forge_get_customer"],
  "PATCH /sites/:siteId/customers/:customerId": ["forge_save_customer"],
  "DELETE /sites/:siteId/customers/:customerId": ["forge_delete_customer"],
  "POST /sites/:siteId/customers/:customerId/notes": ["forge_save_customer_note"],
  "PATCH /sites/:siteId/customers/:customerId/notes/:noteId": ["forge_save_customer_note"],
  "DELETE /sites/:siteId/customers/:customerId/notes/:noteId": ["forge_delete_customer_note"],
};

/** Neither the routes nor the tools touch the database until they are called. */
const services = testServices(undefined as never);

async function registeredTools(): Promise<Set<string>> {
  const server = createForgeMcpServer({
    deps: services,
    principal: keyPrincipal("workspace", allScopes),
    logger: pino({ level: "silent" }),
    options: {
      allowedHosts: [],
      sitesBaseUrl: "http://localhost:3200",
      screenshot: {} as never,
    },
  });
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([server.connect(theirs), client.connect(ours)]);
  const { tools } = await client.listTools();
  await client.close();
  return new Set(tools.map((tool) => tool.name));
}

it("has a tool for every route, or a reason for none", async () => {
  const routes = v1Routes(services, testAuth())
    .routes.filter((route) => route.method !== "ALL")
    .map((route) => `${route.method} ${route.path}`);
  expect(Object.keys(toolsOf).toSorted()).toEqual([...new Set(routes)].toSorted());

  const registered = await registeredTools();
  const missing = Object.values(toolsOf)
    .flatMap((tools) => (typeof tools === "string" ? [] : tools))
    .filter((tool) => !registered.has(tool));
  expect(missing).toEqual([]);
});
