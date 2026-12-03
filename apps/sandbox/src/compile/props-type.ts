import type { FieldDef, Fields } from "@forge/schema";

/** Value types of field kinds that come from @forge/schema; declared as globals next to `Props`. */
const schemaTypes = [
  "RichTextDocument",
  "ImageValue",
  "FileValue",
  "LinkValue",
  "DataRef",
] as const;

function valueType(def: FieldDef, indent: string): string {
  switch (def.kind) {
    case "text":
    case "colour":
    case "collectionRef":
      return "string";
    case "richText":
      return "RichTextDocument";
    case "image":
      return "ImageValue";
    case "file":
      return "FileValue";
    case "link":
      return "LinkValue";
    case "dataRef":
      return "DataRef";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "select":
      return def.options.map((option) => JSON.stringify(option.value)).join(" | ");
    case "list": {
      const item = valueType(def.of, indent);
      return def.of.kind === "select" && def.of.options.length > 1 ? `(${item})[]` : `${item}[]`;
    }
    case "group":
      return objectType(def.fields, indent);
  }
}

function objectType(fields: Fields, indent: string): string {
  const entries = Object.entries(fields);
  if (entries.length === 0) return "{}";
  const inner = `${indent}  `;
  const lines = entries.map(([name, def]) => {
    const present = def.required === true || def.default !== undefined;
    return `${inner}${name}${present ? "" : "?"}: ${valueType(def, inner)};`;
  });
  return `{\n${lines.join("\n")}\n${indent}}`;
}

/**
 * The `Props` type of a custom section: the shape `InferFields` gives its
 * fields after parsing. A field is present when it is required or has a
 * default, and optional otherwise.
 */
export function propsTypeOf(fields: Fields): string {
  return `type Props = ${objectType(fields, "")};`;
}

/** The ambient declarations a section's source sees: `Props` and the value types it uses. */
export function ambientDeclarations(fields: Fields): string {
  const aliases = schemaTypes.map((name) => `type ${name} = import("@forge/schema").${name};`);
  return `${aliases.join("\n")}\n${propsTypeOf(fields)}\n`;
}
