import { z } from "zod";
import type { AgentFunction } from "./operation";

/**
 * Functions as text for agents: a TypeScript-like signature in which a property without a type
 * is a string, after a comment with the access, the description and what the inputs mean.
 */

type JsonSchema = {
  /** The name of a type that is explained in words instead of written out. */
  title?: string;
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
  items?: JsonSchema;
  default?: unknown;
  description?: string;
};

const literal = (value: unknown) => JSON.stringify(value);

/** Properties as `{ a, b?: number }`; none as `object`. */
function braces(properties: string[]): string {
  return properties.length === 0 ? "object" : `{ ${properties.join(", ")} }`;
}

const property = (name: string, type: string, optional = false, standard?: unknown) =>
  `${name}${optional ? "?" : ""}${type === "string" ? "" : `: ${type}`}${standard === undefined ? "" : ` = ${literal(standard)}`}`;

const list = (type: string) => (type.includes(" | ") ? `(${type})[]` : `${type}[]`);

function inputType(schema: JsonSchema): string {
  if (schema.title) return schema.title;
  if (schema.enum) return schema.enum.map(literal).join(" | ");
  if (schema.const !== undefined) return literal(schema.const);
  const options = schema.anyOf ?? schema.oneOf;
  if (options) return [...new Set(options.map(inputType))].join(" | ");
  if (schema.type === "array") return list(schema.items ? inputType(schema.items) : "unknown");
  if (schema.type === "integer") return "number";
  if (schema.type !== "object") return [schema.type ?? "unknown"].flat().join(" | ");
  const { properties = {}, required = [], additionalProperties } = schema;
  if (Object.keys(properties).length === 0 && typeof additionalProperties === "object")
    return Object.keys(additionalProperties).length === 0
      ? "object"
      : `Record<string, ${inputType(additionalProperties)}>`;
  const types = Object.values(properties).map(inputType);
  // Weekdays, for example: the same long type is written once.
  if (types.length > 1 && (types[0]?.length ?? 0) > 12 && new Set(types).size === 1)
    return `Record<${Object.keys(properties).map(literal).join(" | ")}, ${types[0]}>`;
  return braces(
    Object.entries(properties).map(([name, value]) =>
      property(name, inputType(value), !required.includes(name), value.default),
    ),
  );
}

/** The type of an example, by its values; `kind` keeps its value, since it tells shapes apart. */
function exampleType(value: unknown): string {
  if (Array.isArray(value))
    return list([...new Set(value.map(exampleType))].join(" | ") || "unknown");
  if (value === null || typeof value !== "object") return value === null ? "null" : typeof value;
  return braces(
    Object.entries(value)
      .filter(([, inner]) => inner !== undefined)
      .map(([name, inner]) =>
        property(name, name === "kind" ? literal(inner) : exampleType(inner)),
      ),
  );
}

/** What the inputs mean, by path: `settings.theme: …`. */
function notes(schema: JsonSchema, path = ""): string[] {
  const inner = schema.items ?? schema;
  const options = [inner, ...(inner.anyOf ?? [])];
  return options.flatMap(({ properties = {} }) =>
    Object.entries(properties).flatMap(([name, value]) => {
      const at = path ? `${path}.${name}` : name;
      const text = [value, ...(value.anyOf ?? [])].find(({ description }) => description);
      return [...(text ? [`${at}: ${text.description}`] : []), ...notes(value, at)];
    }),
  );
}

export function signature({ name, agents, description, input, example }: AgentFunction): string {
  const schema = z.toJSONSchema(input, { io: "input", unrepresentable: "any" }) as JsonSchema;
  const comment = [`${agents}. ${description}`, ...notes(schema)].join("\n * ");
  const takes = Object.keys(input.shape).length === 0 ? "" : inputType(schema);
  const answers = example === undefined ? "null" : exampleType(example);
  return `/** ${comment} */\n${name}(${takes}): ${answers}`;
}

/** A function in one line, for a choice among several. */
export const headline = ({ name, agents, description }: AgentFunction) =>
  `${name} (${agents}): ${/^.*?[.:](?=\s|$)/s.exec(description)?.[0] ?? description}`;
