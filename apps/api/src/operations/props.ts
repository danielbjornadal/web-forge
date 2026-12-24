import type { FieldDef, Fields } from "@forge/schema";

/**
 * The props of a section type as text for agents, written from its field list: a property
 * without a type is a string, `(120)` is the most characters, and the named values are
 * explained by `propsLegend`.
 */

export const propsLegend =
  "In props, a property without a type is a string and (120) is its most characters. Image is { mediaId, alt }. File is { mediaId, label? }. Link is { type: 'page', pageId, label } or { type: 'url', href, label } (https:, mailto: or tel:). RichText is { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }, with heading (attrs.level 2 to 4), bulletList and orderedList (of listItem) and the marks bold, italic and link. DataRef is { source: '<slug>', path }. MEDIA_ID and PAGE_ID in examples stand for ids.";

const named: Partial<Record<FieldDef["kind"], string>> = {
  richText: "RichText",
  image: "Image",
  file: "File",
  link: "Link",
  dataRef: "DataRef",
  number: "number",
  boolean: "boolean",
};

const range = (min: number | undefined, max: number | undefined) =>
  min === undefined && max === undefined ? "" : `(${min ?? 0}–${max ?? "…"})`;

function fieldType(field: FieldDef): string {
  if (field.kind === "select")
    return field.options.map((option) => JSON.stringify(option.value)).join(" | ");
  if (field.kind === "group") return propsType(field.fields);
  if (field.kind === "list") {
    const of = fieldType(field.of) || "string";
    return `${of.includes(" | ") ? `(${of})` : of}[]${range(field.minItems, field.maxItems)}`;
  }
  if (field.kind === "number") return `number${range(field.min, field.max)}`;
  if (field.kind === "collectionRef") return "a collection's id";
  if (field.kind === "colour") return "hex colour";
  return named[field.kind] ?? "";
}

/** `{ heading(120), image?: Image, items: { title(80) }[](1–24) }` */
export function propsType(fields: Fields): string {
  const properties = Object.entries(fields).map(([name, field]) => {
    const type = fieldType(field);
    const limit = field.kind === "text" && field.maxLength ? `(${field.maxLength})` : "";
    const standard = field.default === undefined ? "" : ` = ${JSON.stringify(field.default)}`;
    return `${name}${field.required ? "" : "?"}${limit}${type ? `: ${type}` : ""}${standard}`;
  });
  return `{ ${properties.join(", ")} }`;
}

/** What the fields' help texts say, by path. */
export function propsNotes(fields: Fields, path = ""): string[] {
  return Object.entries(fields).flatMap(([name, field]) => {
    const at = path ? `${path}.${name}` : name;
    const inner = field.kind === "list" ? field.of : field;
    return [
      ...(field.help ? [`${at}: ${field.help}`] : []),
      ...(inner.kind === "group" ? propsNotes(inner.fields, at) : []),
    ];
  });
}
