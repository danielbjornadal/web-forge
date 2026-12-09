import { z } from "zod";
import { type DataRef, dataRefSchema } from "./data";
import { type RichTextDocument, richTextSchema } from "./rich-text";
import {
  colourSchema,
  type FileValue,
  fileValueSchema,
  type ImageValue,
  idSchema,
  imageValueSchema,
  type LinkValue,
  linkValueSchema,
} from "./values";

/**
 * The field vocabulary. A field declaration is plain JSON, so the same object is
 * the declaration in code (`f.text({...})`), the descriptor the Studio builds
 * forms from, and what a custom section sends over the wire.
 *
 * - `fieldsSchema(fields)`: zod schema that validates values.
 * - `fieldsJsonSchema(fields)`: JSON Schema for MCP tool inputs.
 * - `InferFields<typeof fields>`: the TypeScript type of the values.
 * - `toDescriptor(fields)` / `parseFieldsDescriptor(json)`: to and from the wire.
 *
 * A field that is not `required` and has no `default` may be omitted. A field with
 * a `default` is filled in by `fieldsSchema` when omitted. A required text or rich
 * text field must also be non-empty.
 */

type FieldBase<T> = {
  label: string;
  help?: string;
  required?: boolean;
  default?: T;
};

export type TextField = FieldBase<string> & {
  kind: "text";
  /** Single-line text refuses line breaks. */
  multiline?: boolean;
  maxLength?: number;
  /** `false` for text that is data rather than prose, such as an address or a phone number: it is not translated. */
  translate?: boolean;
};
export type RichTextField = FieldBase<RichTextDocument> & { kind: "richText" };
export type ImageField = FieldBase<ImageValue> & { kind: "image" };
export type FileField = FieldBase<FileValue> & { kind: "file" };
export type LinkField = FieldBase<LinkValue> & { kind: "link" };
export type NumberField = FieldBase<number> & {
  kind: "number";
  min?: number;
  max?: number;
  integer?: boolean;
};
export type BooleanField = FieldBase<boolean> & { kind: "boolean" };
export type SelectOption = { value: string; label: string };
export type SelectField = FieldBase<string> & {
  kind: "select";
  options: readonly SelectOption[];
};
export type ColourField = FieldBase<string> & { kind: "colour" };
export type ListField = FieldBase<readonly unknown[]> & {
  kind: "list";
  /** The item: any field, usually a `group`. */
  of: FieldDef;
  minItems?: number;
  maxItems?: number;
};
export type GroupField = FieldBase<Readonly<Record<string, unknown>>> & {
  kind: "group";
  fields: Fields;
};
/** A collection of the same site, by id. */
export type CollectionRefField = FieldBase<string> & { kind: "collectionRef" };
/** One value of a data source of the same site, by source slug and path. */
export type DataRefField = FieldBase<DataRef> & { kind: "dataRef" };

export type FieldDef =
  | TextField
  | RichTextField
  | ImageField
  | FileField
  | LinkField
  | NumberField
  | BooleanField
  | SelectField
  | ColourField
  | ListField
  | GroupField
  | CollectionRefField
  | DataRefField;

export type FieldKind = FieldDef["kind"];

export type Fields = { readonly [name: string]: FieldDef };

/** A field list as plain JSON: identical in shape to a declaration. */
export type FieldsDescriptor = Fields;

type Options<F extends FieldDef> = Omit<F, "kind">;

/** Field builders. `const` type parameters keep literals (`required: true`, select values) for `InferFields`. */
export const f = {
  text: <const O extends Options<TextField>>(o: O) => ({ kind: "text", ...o }) as const,
  richText: <const O extends Options<RichTextField>>(o: O) => ({ kind: "richText", ...o }) as const,
  image: <const O extends Options<ImageField>>(o: O) => ({ kind: "image", ...o }) as const,
  file: <const O extends Options<FileField>>(o: O) => ({ kind: "file", ...o }) as const,
  link: <const O extends Options<LinkField>>(o: O) => ({ kind: "link", ...o }) as const,
  number: <const O extends Options<NumberField>>(o: O) => ({ kind: "number", ...o }) as const,
  boolean: <const O extends Options<BooleanField>>(o: O) => ({ kind: "boolean", ...o }) as const,
  select: <const O extends Options<SelectField>>(o: O) => ({ kind: "select", ...o }) as const,
  colour: <const O extends Options<ColourField>>(o: O) => ({ kind: "colour", ...o }) as const,
  list: <const O extends Options<ListField>>(o: O) => ({ kind: "list", ...o }) as const,
  group: <const O extends Options<GroupField>>(o: O) => ({ kind: "group", ...o }) as const,
  collectionRef: <const O extends Options<CollectionRefField>>(o: O) =>
    ({ kind: "collectionRef", ...o }) as const,
  dataRef: <const O extends Options<DataRefField>>(o: O) => ({ kind: "dataRef", ...o }) as const,
};

export function defineFields<const F extends Fields>(fields: F): F {
  return fields;
}

type Simplify<T> = { [K in keyof T]: T[K] } & {};

type Mode = "output" | "input";

type FieldValue<F, M extends Mode> = F extends { kind: "text" | "colour" | "collectionRef" }
  ? string
  : F extends { kind: "richText" }
    ? RichTextDocument
    : F extends { kind: "image" }
      ? ImageValue
      : F extends { kind: "file" }
        ? FileValue
        : F extends { kind: "link" }
          ? LinkValue
          : F extends { kind: "number" }
            ? number
            : F extends { kind: "boolean" }
              ? boolean
              : F extends { kind: "select"; options: readonly (infer O)[] }
                ? O extends { value: infer V }
                  ? V
                  : string
                : F extends { kind: "list"; of: infer I }
                  ? FieldValue<I, M>[]
                  : F extends { kind: "group"; fields: infer G extends Fields }
                    ? FieldValues<G, M>
                    : F extends { kind: "dataRef" }
                      ? DataRef
                      : unknown;

/** A field is always present in input when required, and in output also when it has a default. */
type IsPresent<F, M extends Mode> = F extends { required: true }
  ? true
  : M extends "output"
    ? F extends { default: unknown }
      ? true
      : false
    : false;

type FieldValues<F extends Fields, M extends Mode> = Simplify<
  {
    -readonly [K in keyof F as IsPresent<F[K], M> extends true ? K : never]: FieldValue<F[K], M>;
  } & {
    -readonly [K in keyof F as IsPresent<F[K], M> extends true ? never : K]?: FieldValue<F[K], M>;
  }
>;

/** The value type of one field after parsing. */
export type InferField<F> = FieldValue<F, "output">;

/**
 * The parsed value of a field list, with defaults filled in: what renderers and
 * custom sections receive. `type Props = InferFields<typeof fields>`.
 */
export type InferFields<F extends Fields> = FieldValues<F, "output">;

/** What a writer may send for a field list: fields with a default may be omitted. */
export type InferFieldsInput<F extends Fields> = FieldValues<F, "input">;

/** Schema of a present value of the field, without optionality or default. */
export function fieldValueSchema(def: FieldDef): z.ZodType {
  switch (def.kind) {
    case "text": {
      let schema = z.string();
      if (def.required) schema = schema.min(1);
      if (def.maxLength !== undefined) schema = schema.max(def.maxLength);
      if (!def.multiline) schema = schema.regex(/^[^\r\n]*$/, "Line breaks are not allowed");
      return schema;
    }
    case "richText":
      return def.required
        ? richTextSchema.extend({ content: richTextSchema.shape.content.min(1) })
        : richTextSchema;
    case "image":
      return imageValueSchema;
    case "file":
      return fileValueSchema;
    case "link":
      return linkValueSchema;
    case "number": {
      let schema = z.number();
      if (def.integer) schema = schema.int();
      if (def.min !== undefined) schema = schema.min(def.min);
      if (def.max !== undefined) schema = schema.max(def.max);
      return schema;
    }
    case "boolean":
      return z.boolean();
    case "select": {
      const values = def.options.map((option) => option.value);
      return z.enum(values as [string, ...string[]]);
    }
    case "colour":
      return colourSchema;
    case "list": {
      let schema = z.array(withMeta(fieldValueSchema(def.of), def.of));
      if (def.minItems !== undefined) schema = schema.min(def.minItems);
      if (def.maxItems !== undefined) schema = schema.max(def.maxItems);
      return schema;
    }
    case "group":
      return fieldsSchema(def.fields);
    case "collectionRef":
      return idSchema;
    case "dataRef":
      return dataRefSchema;
  }
}

function withMeta(schema: z.ZodType, def: FieldDef): z.ZodType {
  return schema.meta(def.help ? { title: def.label, description: def.help } : { title: def.label });
}

/** Schema of the field as a property: optional unless required, with its default applied. */
export function fieldSchema(def: FieldDef): z.ZodType {
  const value = fieldValueSchema(def);
  const fallback = def.default;
  if (fallback !== undefined)
    return withMeta(
      value.default(() => structuredClone(fallback)),
      def,
    );
  return withMeta(def.required ? value : value.optional(), def);
}

/** Validates the values of a field list. Unknown properties are refused. */
export function fieldsSchema<const F extends Fields>(
  fields: F,
): z.ZodType<InferFields<F>, InferFieldsInput<F>> {
  const shape: Record<string, z.ZodType> = {};
  for (const [name, def] of Object.entries(fields)) shape[name] = fieldSchema(def);
  return z.strictObject(shape) as unknown as z.ZodType<InferFields<F>, InferFieldsInput<F>>;
}

/** JSON Schema of the input a field list accepts, for MCP tool inputs. */
export function fieldsJsonSchema(fields: Fields): Record<string, unknown> {
  return z.toJSONSchema(fieldsSchema(fields), { io: "input", unrepresentable: "any" });
}

/** The field list as plain JSON. */
export function toDescriptor(fields: Fields): FieldsDescriptor {
  return JSON.parse(JSON.stringify(fields)) as FieldsDescriptor;
}

const MAX_FIELDS_PER_LEVEL = 40;
const MAX_DEPTH = 5;
/** The most values the lists' `minItems` may ask a value of the fields to hold. */
const MAX_REQUIRED_VALUES = 1000;

const fieldNameSchema = z
  .string()
  .regex(
    /^[a-z][a-zA-Z0-9]{0,39}$/,
    "Field names are camelCase: a lowercase letter, then letters or digits",
  );

const base = {
  label: z.string().min(1).max(80),
  help: z.string().max(300).optional(),
  required: z.boolean().optional(),
};

const count = z.number().int().min(0).max(1000);

const fieldDefSchema: z.ZodType<FieldDef> = z
  .discriminatedUnion("kind", [
    z.strictObject({
      ...base,
      kind: z.literal("text"),
      default: z.string().optional(),
      multiline: z.boolean().optional(),
      maxLength: z.number().int().min(1).max(100_000).optional(),
      translate: z.boolean().optional(),
    }),
    z.strictObject({ ...base, kind: z.literal("richText"), default: richTextSchema.optional() }),
    z.strictObject({ ...base, kind: z.literal("image"), default: imageValueSchema.optional() }),
    z.strictObject({ ...base, kind: z.literal("file"), default: fileValueSchema.optional() }),
    z.strictObject({ ...base, kind: z.literal("link"), default: linkValueSchema.optional() }),
    z.strictObject({
      ...base,
      kind: z.literal("number"),
      default: z.number().optional(),
      min: z.number().optional(),
      max: z.number().optional(),
      integer: z.boolean().optional(),
    }),
    z.strictObject({ ...base, kind: z.literal("boolean"), default: z.boolean().optional() }),
    z.strictObject({
      ...base,
      kind: z.literal("select"),
      default: z.string().optional(),
      options: z
        .array(
          z.strictObject({ value: z.string().min(1).max(80), label: z.string().min(1).max(80) }),
        )
        .min(1)
        .max(100),
    }),
    z.strictObject({ ...base, kind: z.literal("colour"), default: colourSchema.optional() }),
    z.strictObject({
      ...base,
      kind: z.literal("list"),
      default: z.array(z.unknown()).optional(),
      get of() {
        return fieldDefSchema;
      },
      minItems: count.optional(),
      maxItems: count.optional(),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("group"),
      default: z.record(z.string(), z.unknown()).optional(),
      get fields() {
        return fieldsDescriptorShapeSchema;
      },
    }),
    z.strictObject({ ...base, kind: z.literal("collectionRef"), default: idSchema.optional() }),
    z.strictObject({ ...base, kind: z.literal("dataRef"), default: dataRefSchema.optional() }),
  ])
  .superRefine((def, ctx) => {
    if (
      def.kind === "number" &&
      def.min !== undefined &&
      def.max !== undefined &&
      def.min > def.max
    )
      ctx.addIssue({ code: "custom", path: ["max"], message: "max is below min" });
    if (
      def.kind === "list" &&
      def.minItems !== undefined &&
      def.maxItems !== undefined &&
      def.minItems > def.maxItems
    )
      ctx.addIssue({ code: "custom", path: ["maxItems"], message: "maxItems is below minItems" });
    if (
      def.kind === "select" &&
      new Set(def.options.map((o) => o.value)).size !== def.options.length
    )
      ctx.addIssue({ code: "custom", path: ["options"], message: "Option values must be unique" });
  });

const fieldsDescriptorShapeSchema: z.ZodType<Fields> = z
  .record(fieldNameSchema, fieldDefSchema)
  .refine((fields) => Object.keys(fields).length <= MAX_FIELDS_PER_LEVEL, {
    message: `At most ${MAX_FIELDS_PER_LEVEL} fields per level`,
  });

function depth(fields: Fields): number {
  let max = 1;
  const of = (def: FieldDef): number =>
    def.kind === "group" ? 1 + depth(def.fields) : def.kind === "list" ? 1 + of(def.of) : 1;
  for (const def of Object.values(fields)) max = Math.max(max, of(def));
  return max;
}

/** The fewest values a value holding every field holds, with each list at its `minItems`. */
function requiredValues(fields: Fields): number {
  const of = (def: FieldDef): number =>
    def.kind === "group"
      ? requiredValues(def.fields)
      : def.kind === "list"
        ? (def.minItems ?? 0) * of(def.of)
        : 1;
  let total = 0;
  for (const def of Object.values(fields)) total += of(def);
  return total;
}

function checkDefault(def: FieldDef, path: string[], ctx: z.RefinementCtx) {
  if (def.kind === "group")
    for (const [name, child] of Object.entries(def.fields))
      checkDefault(child, [...path, "fields", name], ctx);
  if (def.kind === "list") checkDefault(def.of, [...path, "of"], ctx);
  if (def.default !== undefined && !fieldValueSchema(def).safeParse(def.default).success)
    ctx.addIssue({
      code: "custom",
      path: [...path, "default"],
      message: "The default is not a valid value of the field",
    });
}

/** Validates a field list received as JSON (a custom section's or a collection's fields). */
export const fieldsDescriptorSchema: z.ZodType<FieldsDescriptor> =
  fieldsDescriptorShapeSchema.superRefine((fields, ctx) => {
    if (depth(fields) > MAX_DEPTH)
      ctx.addIssue({ code: "custom", message: `Fields nest at most ${MAX_DEPTH} levels deep` });
    else if (requiredValues(fields) > MAX_REQUIRED_VALUES)
      ctx.addIssue({
        code: "custom",
        message: `The lists' minItems may ask for at most ${MAX_REQUIRED_VALUES} values in all`,
      });
    for (const [name, def] of Object.entries(fields)) checkDefault(def, [name], ctx);
  });

/** Parses a field list received as JSON; throws a ZodError when it is not a valid descriptor. */
export function parseFieldsDescriptor(input: unknown): FieldsDescriptor {
  return fieldsDescriptorSchema.parse(input);
}
