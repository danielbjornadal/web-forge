import type { Messages } from "../i18n";
import type { FieldErrors } from "./validation";

type Issue = {
  code: string;
  path: PropertyKey[];
  minimum?: unknown;
  maximum?: unknown;
  origin?: string;
  format?: string;
};

type Parser = {
  safeParse: (value: unknown) => { success: boolean; error?: { issues: readonly unknown[] } };
};

/** Errors of a value that a settings schema refuses, by path, in the owner's language. */
export function schemaErrors(schema: Parser, value: unknown, t: Messages["errors"]): FieldErrors {
  const result = schema.safeParse(value);
  const errors: FieldErrors = {};
  if (result.success || !result.error) return errors;
  for (const raw of result.error.issues) {
    const issue = raw as Issue;
    const key = issue.path.map(String).join(".");
    errors[key] ??= message(issue, t);
  }
  return errors;
}

function message(issue: Issue, t: Messages["errors"]): string {
  switch (issue.code) {
    case "too_small":
      return issue.origin === "array" ? t.minItems(Number(issue.minimum)) : t.required;
    case "too_big":
      return issue.origin === "array"
        ? t.maxItems(Number(issue.maximum))
        : t.tooLong(Number(issue.maximum));
    case "invalid_format":
      if (issue.format === "email") return t.email;
      if (issue.format === "url") return t.href;
      if (issue.format === "includes") return t.titleTemplate;
      return t.invalid;
    case "invalid_union":
      return t.href;
    case "invalid_type":
      return t.required;
    default:
      return t.invalid;
  }
}
