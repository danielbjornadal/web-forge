import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  createCollection,
  createCollectionInputSchema,
  createItem,
  deleteCollection,
  deleteItem,
  listCollections,
  listItems,
  reorderItems,
  updateCollection,
  updateCollectionInputSchema,
  updateItem,
} from "../../services/collections";
import { collectionId, itemId, siteId } from "../inputs";
import { annotations, defineTool, type ToolContext } from "../tool";

const fields = z
  .record(z.string(), z.unknown())
  .describe(
    "The field list: { fieldName: { kind, label, required?, … } } with the kinds text, richText, image, file, link, number, boolean, select, colour, list, group and collectionRef, as in a section type's fields.",
  );

const itemData = z
  .record(z.string(), z.unknown())
  .describe("The item's values, one per field of the collection, validated against them.");

const collectionOutput = z.looseObject({
  collection: z.looseObject({ id: z.string(), slug: z.string() }),
});
const itemOutput = z.looseObject({ item: z.looseObject({ id: z.string() }) });

export function registerCollectionTools(server: McpServer, ctx: ToolContext) {
  const { deps, principal } = ctx;

  defineTool(
    server,
    ctx,
    "forge_list_collections",
    {
      title: "List collections",
      description:
        "The site's collections: structured lists (a menu, products, people) with a field list each, for custom sections and outside frontends. Built-in sections take their items in props instead.",
      input: z.strictObject({ siteId }),
      output: z.looseObject({ collections: z.array(z.looseObject({ id: z.string() })) }),
      annotations: annotations.read,
    },
    async ({ siteId: site }) => {
      const collections = await listCollections(deps, principal, site);
      return { summary: `${collections.length} collections`, data: { collections } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_create_collection",
    {
      title: "Create a collection",
      description: "Creates a collection with a slug, a name and a field list for its items.",
      input: z.strictObject({
        siteId,
        slug: createCollectionInputSchema.shape.slug,
        name: createCollectionInputSchema.shape.name,
        fields,
      }),
      output: collectionOutput,
      annotations: annotations.create,
    },
    async ({ siteId: site, ...input }) => {
      const collection = await createCollection(deps, principal, site, input);
      return {
        summary: `Created collection ${collection.slug} (${collection.id}).`,
        data: { collection },
      };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_update_collection",
    {
      title: "Update a collection",
      description:
        "Changes a collection's slug, name or field list. A new field list replaces the old one; items that no longer match are reported by forge_validate_site.",
      input: z.strictObject({
        siteId,
        collectionId,
        slug: updateCollectionInputSchema.shape.slug,
        name: updateCollectionInputSchema.shape.name,
        fields: fields.optional(),
      }),
      output: collectionOutput,
      annotations: annotations.update,
    },
    async ({ siteId: site, collectionId: id, ...input }) => {
      const collection = await updateCollection(deps, principal, site, id, input);
      return { summary: `Updated collection ${collection.slug}.`, data: { collection } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_delete_collection",
    {
      title: "Delete a collection",
      description: "Deletes a collection with all its items.",
      input: z.strictObject({ siteId, collectionId }),
      output: z.looseObject({ deleted: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site, collectionId: id }) => {
      await deleteCollection(deps, principal, site, id);
      return { summary: `Deleted collection ${id}.`, data: { deleted: id } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_list_items",
    {
      title: "List items",
      description: "A collection's items in order, with their data.",
      input: z.strictObject({ siteId, collectionId }),
      output: z.looseObject({ items: z.array(z.looseObject({ id: z.string() })) }),
      annotations: annotations.read,
    },
    async ({ siteId: site, collectionId: id }) => {
      const items = await listItems(deps, principal, site, id);
      return { summary: `${items.length} items`, data: { items } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_create_item",
    {
      title: "Create an item",
      description: "Adds an item to a collection, at index or at the end.",
      input: z.strictObject({
        siteId,
        collectionId,
        data: itemData,
        index: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("0 puts it first; at the end when absent."),
      }),
      output: itemOutput,
      annotations: annotations.create,
    },
    async ({ siteId: site, collectionId: id, ...input }) => {
      const item = await createItem(deps, principal, site, id, input);
      return { summary: `Created item ${item.id}.`, data: { item } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_update_item",
    {
      title: "Update an item",
      description: "Replaces an item's data with the data you send (all of it).",
      input: z.strictObject({ siteId, collectionId, itemId, data: itemData }),
      output: itemOutput,
      annotations: annotations.update,
    },
    async ({ siteId: site, collectionId: id, itemId: item, data }) => {
      const updated = await updateItem(deps, principal, site, id, item, { data });
      return { summary: `Updated item ${updated.id}.`, data: { item: updated } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_delete_item",
    {
      title: "Delete an item",
      description: "Deletes an item from a collection.",
      input: z.strictObject({ siteId, collectionId, itemId }),
      output: z.looseObject({ deleted: z.string() }),
      annotations: annotations.remove,
    },
    async ({ siteId: site, collectionId: id, itemId: item }) => {
      await deleteItem(deps, principal, site, id, item);
      return { summary: `Deleted item ${item}.`, data: { deleted: item } };
    },
  );

  defineTool(
    server,
    ctx,
    "forge_reorder_items",
    {
      title: "Reorder items",
      description:
        "Sets the order of a collection's items. List every item id of the collection once.",
      input: z.strictObject({
        siteId,
        collectionId,
        itemIds: z.array(z.string()).max(10_000).describe("Every item id, in the new order."),
      }),
      output: z.looseObject({ items: z.array(z.looseObject({ id: z.string() })) }),
      annotations: annotations.update,
    },
    async ({ siteId: site, collectionId: id, itemIds }) => {
      const items = await reorderItems(deps, principal, site, id, { itemIds });
      return { summary: `Reordered ${items.length} items.`, data: { items } };
    },
  );
}
