import type { DataRef } from "./data";
import type { FieldDef, Fields } from "./fields";
import { type RichTextDocument, richTextLinks } from "./rich-text";
import type { FileValue, ImageValue, LinkValue } from "./values";

export type IssuePath = (string | number)[];

/** A reference from a field value to another row of the same site; a data source by slug. */
export type Reference = {
  kind: "page" | "media" | "collection" | "dataSource";
  id: string;
  path: IssuePath;
};

/**
 * Every page, media, collection and data source reference in values of `fields`.
 * Expects values that passed `fieldsSchema(fields)`.
 */
export function collectReferences(
  fields: Fields,
  values: Readonly<Record<string, unknown>>,
  path: IssuePath = [],
): Reference[] {
  const references: Reference[] = [];
  const visit = (def: FieldDef, value: unknown, at: IssuePath) => {
    if (value === undefined) return;
    switch (def.kind) {
      case "link": {
        const link = value as LinkValue;
        if (link.type === "page") references.push({ kind: "page", id: link.pageId, path: at });
        return;
      }
      case "richText":
        for (const link of richTextLinks(value as RichTextDocument))
          if (link.type === "page") references.push({ kind: "page", id: link.pageId, path: at });
        return;
      case "image":
      case "file":
        references.push({ kind: "media", id: (value as ImageValue | FileValue).mediaId, path: at });
        return;
      case "collectionRef":
        references.push({ kind: "collection", id: value as string, path: at });
        return;
      case "dataRef":
        references.push({ kind: "dataSource", id: (value as DataRef).source, path: at });
        return;
      case "list":
        (value as unknown[]).forEach((item, index) => {
          visit(def.of, item, [...at, index]);
        });
        return;
      case "group":
        references.push(...collectReferences(def.fields, value as Record<string, unknown>, at));
        return;
      default:
        return;
    }
  };
  for (const [name, def] of Object.entries(fields)) visit(def, values[name], [...path, name]);
  return references;
}
