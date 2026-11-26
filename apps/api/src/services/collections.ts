import {
  and,
  asc,
  type CollectionItemRow,
  type CollectionRow,
  collectionItems,
  collections,
  count,
  eq,
  gte,
  max,
  sql,
} from "@forge/db";
import { collectionSchema, type FieldsDescriptor, fieldsDescriptorSchema } from "@forge/schema";
import { z } from "zod";
import { authorizeSite } from "../auth/authorize";
import type { Principal } from "../auth/principal";
import { AppError } from "../errors";
import { recordAudit } from "./audit";
import { itemDataIssues, throwIfIssues } from "./content-rules";
import { type DbOrTx, isUuid, pgErrorCode, type Tx, UNIQUE_VIOLATION } from "./db";
import type { ServiceDeps } from "./deps";
import { touchDraft } from "./draft";

export type CollectionView = {
  id: string;
  slug: string;
  name: string;
  fields: CollectionRow["fields"];
  itemCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ItemView = {
  id: string;
  collectionId: string;
  data: Record<string, unknown>;
  position: number;
  updatedAt: string;
};

function collectionView(row: CollectionRow, itemCount: number): CollectionView {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    fields: row.fields,
    itemCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function itemView(row: CollectionItemRow): ItemView {
  return {
    id: row.id,
    collectionId: row.collectionId,
    data: row.data,
    position: row.position,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Parses a field list; issues are reported under `fields`. */
function parseFields(input: unknown): FieldsDescriptor {
  const parsed = fieldsDescriptorSchema.safeParse(input);
  if (parsed.success) return parsed.data;
  throw new AppError(
    "validation_failed",
    "The field list is invalid",
    parsed.error.issues.map((issue) => ({
      path: ["fields", ...issue.path.map(String)],
      message: issue.message,
    })),
  );
}

const collectionNotFound = () => new AppError("not_found", "Collection not found");
const itemNotFound = () => new AppError("not_found", "Item not found");
const slugTaken = (slug: string) =>
  new AppError("conflict", `The site has a collection ${slug}`, { field: "slug" });

async function itemCount(db: DbOrTx, collectionId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(collectionItems)
    .where(eq(collectionItems.collectionId, collectionId));
  return row?.n ?? 0;
}

async function findCollection(
  db: DbOrTx,
  siteId: string,
  collectionId: string,
  lock = false,
): Promise<CollectionRow> {
  if (!isUuid(collectionId)) throw collectionNotFound();
  const query = db
    .select()
    .from(collections)
    .where(and(eq(collections.siteId, siteId), eq(collections.id, collectionId)));
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw collectionNotFound();
  return row;
}

export async function listCollections(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
): Promise<CollectionView[]> {
  await authorizeSite(deps.db, principal, siteId, "read");
  const rows = await deps.db
    .select({ collection: collections, items: sql<number>`count(${collectionItems.id})::int` })
    .from(collections)
    .leftJoin(collectionItems, eq(collectionItems.collectionId, collections.id))
    .where(eq(collections.siteId, siteId))
    .groupBy(collections.id)
    .orderBy(asc(collections.createdAt), asc(collections.slug));
  return rows.map((r) => collectionView(r.collection, r.items));
}

export async function getCollection(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  collectionId: string,
): Promise<CollectionView> {
  await authorizeSite(deps.db, principal, siteId, "read");
  const row = await findCollection(deps.db, siteId, collectionId);
  return collectionView(row, await itemCount(deps.db, row.id));
}

export const createCollectionInputSchema = z.strictObject({
  slug: collectionSchema.shape.slug,
  name: collectionSchema.shape.name,
  /** A field list, validated like a custom section's. */
  fields: z.unknown(),
});

export async function createCollection(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  input: z.input<typeof createCollectionInputSchema>,
): Promise<CollectionView> {
  const data = createCollectionInputSchema.parse(input);
  const fields = parseFields(data.fields);
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  try {
    return await deps.db.transaction(async (tx) => {
      await touchDraft(tx, siteId);
      const [row] = await tx
        .insert(collections)
        .values({ siteId, slug: data.slug, name: data.name, fields })
        .returning();
      if (!row) throw new Error("Insert returned no row");
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId,
        action: "collection.create",
        details: { collectionId: row.id, slug: row.slug },
      });
      return collectionView(row, 0);
    });
  } catch (error) {
    if (pgErrorCode(error) === UNIQUE_VIOLATION) throw slugTaken(data.slug);
    throw error;
  }
}

export const updateCollectionInputSchema = z.strictObject({
  slug: collectionSchema.shape.slug.optional(),
  name: collectionSchema.shape.name.optional(),
  /** Replaces the field list. Items that no longer match are reported when the draft is validated. */
  fields: z.unknown().optional(),
});

export async function updateCollection(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  collectionId: string,
  input: z.input<typeof updateCollectionInputSchema>,
): Promise<CollectionView> {
  const data = updateCollectionInputSchema.parse(input);
  const fields = data.fields === undefined ? undefined : parseFields(data.fields);
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  try {
    return await deps.db.transaction(async (tx) => {
      await touchDraft(tx, siteId);
      const current = await findCollection(tx, siteId, collectionId, true);
      const [row] = await tx
        .update(collections)
        .set({
          ...(data.slug !== undefined && { slug: data.slug }),
          ...(data.name !== undefined && { name: data.name }),
          ...(fields !== undefined && { fields }),
        })
        .where(eq(collections.id, current.id))
        .returning();
      if (!row) throw collectionNotFound();
      await recordAudit(tx, {
        actor: principal,
        workspaceId: site.workspaceId,
        siteId,
        action: "collection.update",
        details: { collectionId: row.id, fields: Object.keys(data) },
      });
      return collectionView(row, await itemCount(tx, row.id));
    });
  } catch (error) {
    if (data.slug && pgErrorCode(error) === UNIQUE_VIOLATION) throw slugTaken(data.slug);
    throw error;
  }
}

/** Deletes a collection with its items. */
export async function deleteCollection(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  collectionId: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  await deps.db.transaction(async (tx) => {
    await touchDraft(tx, siteId);
    const row = await findCollection(tx, siteId, collectionId, true);
    await tx.delete(collections).where(eq(collections.id, row.id));
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId,
      action: "collection.delete",
      details: { collectionId: row.id, slug: row.slug },
    });
  });
}

export async function listItems(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  collectionId: string,
): Promise<ItemView[]> {
  await authorizeSite(deps.db, principal, siteId, "read");
  const collection = await findCollection(deps.db, siteId, collectionId);
  const rows = await deps.db
    .select()
    .from(collectionItems)
    .where(eq(collectionItems.collectionId, collection.id))
    .orderBy(asc(collectionItems.position), asc(collectionItems.createdAt));
  return rows.map(itemView);
}

async function findItem(tx: Tx, collectionId: string, itemId: string): Promise<CollectionItemRow> {
  if (!isUuid(itemId)) throw itemNotFound();
  const [row] = await tx
    .select()
    .from(collectionItems)
    .where(and(eq(collectionItems.collectionId, collectionId), eq(collectionItems.id, itemId)))
    .for("update");
  if (!row) throw itemNotFound();
  return row;
}

export const createItemInputSchema = z.strictObject({
  data: z.record(z.string(), z.unknown()),
  /** Position among the collection's items; at the end when absent. */
  index: z.number().int().nonnegative().optional(),
});

export async function createItem(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  collectionId: string,
  input: z.input<typeof createItemInputSchema>,
): Promise<ItemView> {
  const data = createItemInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  return deps.db.transaction(async (tx) => {
    await touchDraft(tx, siteId);
    const collection = await findCollection(tx, siteId, collectionId, true);
    throwIfIssues(
      await itemDataIssues(tx, siteId, collection.fields, data.data),
      "The item is invalid",
    );
    let position: number;
    if (data.index === undefined) {
      const [last] = await tx
        .select({ value: max(collectionItems.position) })
        .from(collectionItems)
        .where(eq(collectionItems.collectionId, collection.id));
      position = (last?.value ?? -1) + 1;
    } else {
      position = data.index;
      await tx
        .update(collectionItems)
        .set({ position: sql`${collectionItems.position} + 1` })
        .where(
          and(
            eq(collectionItems.collectionId, collection.id),
            gte(collectionItems.position, position),
          ),
        );
    }
    const [row] = await tx
      .insert(collectionItems)
      .values({ collectionId: collection.id, data: data.data, position })
      .returning();
    if (!row) throw new Error("Insert returned no row");
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId,
      action: "item.create",
      details: { collectionId: collection.id, itemId: row.id },
    });
    return itemView(row);
  });
}

export const updateItemInputSchema = z.strictObject({
  /** All of the item's data. */
  data: z.record(z.string(), z.unknown()),
});

export async function updateItem(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  collectionId: string,
  itemId: string,
  input: z.input<typeof updateItemInputSchema>,
): Promise<ItemView> {
  const data = updateItemInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  return deps.db.transaction(async (tx) => {
    await touchDraft(tx, siteId);
    const collection = await findCollection(tx, siteId, collectionId);
    const item = await findItem(tx, collection.id, itemId);
    throwIfIssues(
      await itemDataIssues(tx, siteId, collection.fields, data.data),
      "The item is invalid",
    );
    const [row] = await tx
      .update(collectionItems)
      .set({ data: data.data })
      .where(eq(collectionItems.id, item.id))
      .returning();
    if (!row) throw itemNotFound();
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId,
      action: "item.update",
      details: { collectionId: collection.id, itemId: row.id },
    });
    return itemView(row);
  });
}

export async function deleteItem(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  collectionId: string,
  itemId: string,
): Promise<void> {
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  await deps.db.transaction(async (tx) => {
    await touchDraft(tx, siteId);
    const collection = await findCollection(tx, siteId, collectionId);
    const item = await findItem(tx, collection.id, itemId);
    await tx.delete(collectionItems).where(eq(collectionItems.id, item.id));
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId,
      action: "item.delete",
      details: { collectionId: collection.id, itemId: item.id },
    });
  });
}

export const reorderItemsInputSchema = z.strictObject({
  /** Every item id of the collection, in the new order. */
  itemIds: z.array(z.string()).max(10_000),
});

export async function reorderItems(
  deps: Pick<ServiceDeps, "db">,
  principal: Principal,
  siteId: string,
  collectionId: string,
  input: z.input<typeof reorderItemsInputSchema>,
): Promise<ItemView[]> {
  const data = reorderItemsInputSchema.parse(input);
  const site = await authorizeSite(deps.db, principal, siteId, "write");
  return deps.db.transaction(async (tx) => {
    await touchDraft(tx, siteId);
    const collection = await findCollection(tx, siteId, collectionId, true);
    const rows = await tx
      .select({ id: collectionItems.id })
      .from(collectionItems)
      .where(eq(collectionItems.collectionId, collection.id))
      .for("update");
    const known = new Set(rows.map((r) => r.id));
    const given = new Set(data.itemIds);
    if (
      given.size !== data.itemIds.length ||
      given.size !== known.size ||
      ![...given].every((id) => known.has(id))
    )
      throw new AppError(
        "validation_failed",
        "itemIds must list every item of the collection once",
        [{ path: ["itemIds"], message: `The collection has ${known.size} items` }],
      );
    const updated: CollectionItemRow[] = [];
    for (const [position, id] of data.itemIds.entries()) {
      const [row] = await tx
        .update(collectionItems)
        .set({ position })
        .where(eq(collectionItems.id, id))
        .returning();
      if (row) updated.push(row);
    }
    await recordAudit(tx, {
      actor: principal,
      workspaceId: site.workspaceId,
      siteId,
      action: "items.reorder",
      details: { collectionId: collection.id, items: data.itemIds.length },
    });
    return updated.map(itemView);
  });
}
