import { z } from "zod";
import {
  type CollectionView,
  createCollection,
  createCollectionInputSchema,
  createItem,
  deleteCollection,
  deleteItem,
  getCollection,
  type ItemView,
  listCollections,
  listItems,
  reorderItems,
  updateCollection,
  updateCollectionInputSchema,
  updateItem,
} from "../services/collections";
import { siteId } from "./inputs";
import { operation, removal } from "./operation";

const collections = "/sites/:siteId/collections" as const;
const items = `${collections}/:collectionId/items` as const;

const collectionId = z.string().describe("from listCollections");
const itemId = z.string().describe("from listItems");

export const fields = z
  .record(z.string(), z.unknown())
  .describe(
    "{ fieldName: { kind, label, required?, … } }, with the kinds text, richText, image, file, link, number, boolean, select, colour, list, group and collectionRef",
  );

const data = z.record(z.string(), z.unknown()).describe("a value per field");

const collection: CollectionView = {
  id: "7e6d5c4b-3a29-4817-a605-f4e3d2c1b0a9",
  slug: "meny",
  name: "Meny",
  fields: {},
  itemCount: 12,
  createdAt: "2030-01-05T09:00:00.000Z",
  updatedAt: "2030-01-05T09:00:00.000Z",
};

const item: ItemView = {
  id: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
  collectionId: collection.id,
  data: {},
  position: 0,
  updatedAt: "2030-01-05T09:00:00.000Z",
};

/** Structured lists of a site, for custom sections and outside frontends. */
export const collectionOperations = [
  operation({
    name: "listCollections",
    route: `GET ${collections}`,
    agents: "read",
    description:
      "The site's collections: structured lists (a menu, products) with a field list each, for custom sections and outside frontends. Built-in sections take their items in props instead. Needs sites:read.",
    input: z.strictObject({ siteId }),
    run: async ({ deps, principal }, input) => ({
      collections: await listCollections(deps, principal, input.siteId),
    }),
    example: { collections: [collection] },
  }),
  operation({
    name: "createCollection",
    route: `POST ${collections}`,
    agents: "write",
    module: null,
    status: 201,
    description: "Creates a collection with a field list for its items. Needs sites:write.",
    input: z.strictObject({
      siteId,
      slug: createCollectionInputSchema.shape.slug,
      name: createCollectionInputSchema.shape.name,
      fields,
    }),
    run: async ({ deps, principal }, { siteId: site, ...input }) => ({
      collection: await createCollection(deps, principal, site, input),
    }),
    example: { collection },
  }),
  operation({
    name: "getCollection",
    route: `GET ${collections}/:collectionId`,
    agents: { none: "listCollections answers every collection in full" },
    input: z.strictObject({ siteId, collectionId }),
    run: async ({ deps, principal }, input) => ({
      collection: await getCollection(deps, principal, input.siteId, input.collectionId),
    }),
  }),
  operation({
    name: "updateCollection",
    route: `PATCH ${collections}/:collectionId`,
    agents: "write",
    module: null,
    description:
      "Changes a collection's slug, name or whole field list. validateSite reports items that no longer match. Needs sites:write.",
    input: z.strictObject({
      siteId,
      collectionId,
      slug: updateCollectionInputSchema.shape.slug,
      name: updateCollectionInputSchema.shape.name,
      fields: fields.optional(),
    }),
    run: async ({ deps, principal }, { siteId: site, collectionId: id, ...input }) => ({
      collection: await updateCollection(deps, principal, site, id, input),
    }),
    example: { collection },
  }),
  removal({
    name: "deleteCollection",
    route: `DELETE ${collections}/:collectionId`,
    description: "Deletes a collection of the draft with all its items. Needs sites:write.",
    input: z.strictObject({ siteId, collectionId }),
    run: ({ deps, principal }, input) =>
      deleteCollection(deps, principal, input.siteId, input.collectionId),
  }),
  operation({
    name: "listItems",
    route: `GET ${items}`,
    agents: "read",
    description: "A collection's items in order. Needs sites:read.",
    input: z.strictObject({ siteId, collectionId }),
    run: async ({ deps, principal }, input) => ({
      items: await listItems(deps, principal, input.siteId, input.collectionId),
    }),
    example: { items: [item] },
  }),
  operation({
    name: "createItem",
    route: `POST ${items}`,
    agents: "write",
    module: null,
    status: 201,
    description:
      "Adds an item to a collection, at index (0 is first) or at the end. Needs sites:write.",
    input: z.strictObject({
      siteId,
      collectionId,
      data,
      index: z.number().int().nonnegative().optional(),
    }),
    run: async ({ deps, principal }, { siteId: site, collectionId: id, ...input }) => ({
      item: await createItem(deps, principal, site, id, input),
    }),
    example: { item },
  }),
  operation({
    name: "reorderItems",
    route: `POST ${items}/reorder`,
    agents: "write",
    module: null,
    description: "Sets the order of the items: every item id once. Needs sites:write.",
    input: z.strictObject({
      siteId,
      collectionId,
      itemIds: z.array(z.string()).max(10_000),
    }),
    run: async ({ deps, principal }, { siteId: site, collectionId: id, ...input }) => ({
      items: await reorderItems(deps, principal, site, id, input),
    }),
    example: { items: [item] },
  }),
  operation({
    name: "updateItem",
    route: `PATCH ${items}/:itemId`,
    agents: "write",
    module: null,
    description: "Replaces all of an item's data. Needs sites:write.",
    input: z.strictObject({ siteId, collectionId, itemId, data }),
    run: async ({ deps, principal }, { siteId: site, collectionId: id, itemId: of, ...input }) => ({
      item: await updateItem(deps, principal, site, id, of, input),
    }),
    example: { item },
  }),
  operation({
    name: "deleteItem",
    route: `DELETE ${items}/:itemId`,
    agents: "write",
    module: null,
    description: "Removes an item from a collection of the draft. Needs sites:write.",
    input: z.strictObject({ siteId, collectionId, itemId }),
    run: ({ deps, principal }, input) =>
      deleteItem(deps, principal, input.siteId, input.collectionId, input.itemId),
    example: undefined,
  }),
];
