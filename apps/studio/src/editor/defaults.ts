import type { FieldDef, Fields, RichTextDocument } from "@forge/schema";

export type StarterContext = {
  /** The label in the owner's language, used as placeholder text a new section starts with. */
  label: (label: string) => string;
  /** The home page, for a required link. */
  homePageId: string | undefined;
};

/**
 * Values a new section starts with: defaults, and placeholder content for required
 * fields where one can be made. Required images, files and collections stay empty
 * for the owner to choose.
 */
export function starterValues(fields: Fields, ctx: StarterContext): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [name, def] of Object.entries(fields)) {
    const value = starterValue(def, ctx);
    if (value !== undefined) values[name] = value;
  }
  return values;
}

function paragraphDoc(text: string): RichTextDocument {
  return { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] };
}

function starterValue(def: FieldDef, ctx: StarterContext): unknown {
  if (def.default !== undefined) return structuredClone(def.default);
  if (def.kind === "list") {
    const count = def.minItems ?? (def.required ? 1 : 0);
    if (count === 0) return def.required ? [] : undefined;
    return Array.from({ length: count }, () => starterValue({ ...def.of, required: true }, ctx));
  }
  if (!def.required) return undefined;
  switch (def.kind) {
    case "text":
      return ctx.label(def.label).slice(0, def.maxLength ?? 200);
    case "richText":
      return paragraphDoc(ctx.label(def.label));
    case "link":
      return ctx.homePageId
        ? { type: "page", pageId: ctx.homePageId, label: ctx.label(def.label).slice(0, 120) }
        : undefined;
    case "number":
      return def.min ?? 0;
    case "boolean":
      return false;
    case "select":
      return def.options[0]?.value;
    case "colour":
      return "#000000";
    case "group":
      return starterValues(def.fields, ctx);
    default:
      return undefined;
  }
}

/** A new, empty list item for the owner to fill in: defaults only, groups as empty objects. */
export function emptyItem(def: FieldDef): unknown {
  if (def.default !== undefined) return structuredClone(def.default);
  switch (def.kind) {
    case "group": {
      const values: Record<string, unknown> = {};
      for (const [name, child] of Object.entries(def.fields)) {
        const value = child.default !== undefined ? structuredClone(child.default) : undefined;
        if (value !== undefined) values[name] = value;
        else if (child.required && child.kind === "text") values[name] = "";
      }
      return values;
    }
    case "text":
      return "";
    case "link":
      return { type: "url", href: "", label: "" };
    case "boolean":
      return false;
    case "list":
      return [];
    default:
      return undefined;
  }
}
