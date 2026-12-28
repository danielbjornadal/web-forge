import type { FieldDef, Fields, Issue } from "@forge/schema";
import { fieldsSchema, planLimits } from "@forge/schema";
import type { Messages } from "../i18n";
import { fieldAt, getAt, isRecord, type Path, pathKey } from "./values";

/** Error messages by value path (`items.0.title`). */
export type FieldErrors = Record<string, string>;

type ErrorText = Messages["errors"];

type Schema = ReturnType<typeof fieldsSchema>;
type ZodIssue = NonNullable<ReturnType<Schema["safeParse"]>["error"]>["issues"][number];

const schemas = new WeakMap<Fields, Schema>();

function schemaOf(fields: Fields): Schema {
  let schema = schemas.get(fields);
  if (!schema) {
    schema = fieldsSchema(fields);
    schemas.set(fields, schema);
  }
  return schema;
}

function messageFor(
  issue: ZodIssue,
  def: FieldDef | undefined,
  rest: Path,
  missing: boolean,
  t: ErrorText,
): string {
  if (!def) return t.invalid;
  if (def.kind === "link" && rest[0] === "href") return t.href;
  if (def.kind === "link" && rest[0] === "label") return t.linkLabel;
  if (missing) {
    if (def.kind === "image") return t.pickImage;
    if (def.kind === "file") return t.pickFile;
    return t.required;
  }
  switch (issue.code) {
    case "too_small":
      if (issue.origin === "array") return t.minItems(Number(issue.minimum));
      if (issue.origin === "number") return t.min(Number(issue.minimum));
      return Number(issue.minimum) <= 1 ? t.required : t.invalid;
    case "too_big":
      if (issue.origin === "array") return t.maxItems(Number(issue.maximum));
      if (issue.origin === "number") return t.max(Number(issue.maximum));
      return t.tooLong(Number(issue.maximum));
    case "invalid_format":
      if (def.kind === "colour") return t.colour;
      if (def.kind === "text") return t.lineBreaks;
      return t.invalid;
    case "invalid_type":
      if (issue.expected === "int") return t.integer;
      if (def.kind === "number") return t.number;
      return t.invalid;
    case "invalid_value":
      return t.pickOption;
    default:
      return t.invalid;
  }
}

/**
 * Validates values against their field list with the field's own zod schema, plus one
 * Studio rule: an image needs alternative text unless it is marked decorative (`alt: ""`).
 */
export function validateValues(fields: Fields, values: unknown, t: ErrorText): FieldErrors {
  const errors: FieldErrors = {};
  const result = schemaOf(fields).safeParse(values);
  if (!result.success)
    for (const issue of result.error.issues) {
      const path = issue.path.map((key: PropertyKey) =>
        typeof key === "number" ? key : String(key),
      );
      const located = fieldAt(fields, path);
      const fieldPath = located ? path.slice(0, path.length - located.rest.length) : path;
      const missing = getAt(values, path) === undefined;
      const key = pathKey(fieldPath);
      errors[key] ??= messageFor(issue, located?.def, located?.rest ?? [], missing, t);
    }
  checkAltText(fields, values, [], errors, t);
  return errors;
}

function checkAltText(
  fields: Fields,
  values: unknown,
  at: Path,
  errors: FieldErrors,
  t: ErrorText,
) {
  if (!isRecord(values)) return;
  for (const [name, def] of Object.entries(fields))
    visitAlt(def, values[name], [...at, name], errors, t);
}

function visitAlt(def: FieldDef, value: unknown, at: Path, errors: FieldErrors, t: ErrorText) {
  if (value === undefined) return;
  if (def.kind === "image" && isRecord(value) && value.mediaId && value.alt === undefined) {
    errors[pathKey(at)] ??= t.altRequired;
  } else if (def.kind === "group") checkAltText(def.fields, value, at, errors, t);
  else if (def.kind === "list" && Array.isArray(value))
    value.forEach((item, index) => {
      visitAlt(def.of, item, [...at, index], errors, t);
    });
}

export function hasErrors(errors: FieldErrors): boolean {
  return Object.keys(errors).length > 0;
}

/**
 * Errors of an API `invalid_props` answer, by value path: issue paths are cut at `prefix`
 * (such as `["props"]`) and pointed at the field they fall in.
 */
export function serverErrors(
  fields: Fields,
  issues: readonly Issue[],
  prefix: Path,
  t: ErrorText,
): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of issues) {
    const head = issue.path.slice(0, prefix.length);
    if (pathKey(head) !== pathKey(prefix)) continue;
    const path = issue.path.slice(prefix.length);
    const located = fieldAt(fields, path);
    const fieldPath = located ? path.slice(0, path.length - located.rest.length) : path;
    const key = pathKey(fieldPath);
    errors[key] ??= issueText(issue, t);
  }
  return errors;
}

export function issueText(issue: Pick<Issue, "code" | "message" | "reason">, t: ErrorText): string {
  switch (issue.code) {
    case "dangling_media_ref":
      return t.missingMedia;
    case "dangling_page_link":
      return t.missingPage;
    case "dangling_collection_ref":
      return t.missingCollection;
    case "dangling_data_ref":
      return t.missingDataSource;
    case "not_in_plan":
      return planLimits.some((limit) => limit === issue.reason) ? t.overPlan : t.notInPlan;
    default:
      return issue.message;
  }
}
