import { Hono } from "hono";
import type { AppEnv } from "../../env";
import {
  createCollection,
  createItem,
  deleteCollection,
  deleteItem,
  getCollection,
  listCollections,
  listItems,
  reorderItems,
  updateCollection,
  updateItem,
} from "../../services/collections";
import type { ServiceDeps } from "../../services/deps";
import { readJson } from "./http";

export function collectionRoutes(deps: ServiceDeps) {
  const base = "/sites/:siteId/collections";
  return new Hono<AppEnv>()
    .get(base, async (c) =>
      c.json({
        collections: await listCollections(deps, c.get("principal"), c.req.param("siteId")),
      }),
    )
    .post(base, async (c) => {
      const collection = await createCollection(
        deps,
        c.get("principal"),
        c.req.param("siteId"),
        (await readJson(c)) as Parameters<typeof createCollection>[3],
      );
      return c.json({ collection }, 201);
    })
    .get(`${base}/:collectionId`, async (c) => {
      const { siteId, collectionId } = c.req.param();
      return c.json({
        collection: await getCollection(deps, c.get("principal"), siteId, collectionId),
      });
    })
    .patch(`${base}/:collectionId`, async (c) => {
      const { siteId, collectionId } = c.req.param();
      const body = (await readJson(c)) as Parameters<typeof updateCollection>[4];
      return c.json({
        collection: await updateCollection(deps, c.get("principal"), siteId, collectionId, body),
      });
    })
    .delete(`${base}/:collectionId`, async (c) => {
      const { siteId, collectionId } = c.req.param();
      await deleteCollection(deps, c.get("principal"), siteId, collectionId);
      return c.body(null, 204);
    })
    .get(`${base}/:collectionId/items`, async (c) => {
      const { siteId, collectionId } = c.req.param();
      return c.json({ items: await listItems(deps, c.get("principal"), siteId, collectionId) });
    })
    .post(`${base}/:collectionId/items`, async (c) => {
      const { siteId, collectionId } = c.req.param();
      const body = (await readJson(c)) as Parameters<typeof createItem>[4];
      const item = await createItem(deps, c.get("principal"), siteId, collectionId, body);
      return c.json({ item }, 201);
    })
    .post(`${base}/:collectionId/items/reorder`, async (c) => {
      const { siteId, collectionId } = c.req.param();
      const body = (await readJson(c)) as Parameters<typeof reorderItems>[4];
      return c.json({
        items: await reorderItems(deps, c.get("principal"), siteId, collectionId, body),
      });
    })
    .patch(`${base}/:collectionId/items/:itemId`, async (c) => {
      const { siteId, collectionId, itemId } = c.req.param();
      const body = (await readJson(c)) as Parameters<typeof updateItem>[5];
      return c.json({
        item: await updateItem(deps, c.get("principal"), siteId, collectionId, itemId, body),
      });
    })
    .delete(`${base}/:collectionId/items/:itemId`, async (c) => {
      const { siteId, collectionId, itemId } = c.req.param();
      await deleteItem(deps, c.get("principal"), siteId, collectionId, itemId);
      return c.body(null, 204);
    });
}
