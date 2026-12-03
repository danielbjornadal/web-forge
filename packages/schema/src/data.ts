import { z } from "zod";
import { httpUrlSchema, slugSchema } from "./values";

/** At most this many data sources per site. */
export const MAX_DATA_SOURCES = 10;
export const MIN_REFRESH_SECONDS = 60;
export const MAX_REFRESH_SECONDS = 86_400;
export const DEFAULT_REFRESH_SECONDS = 300;

/**
 * A data source of a site: a public address answering JSON to a GET, read again every
 * `refreshSeconds`. Sections show its values; pages follow it without a publish.
 */
export const dataSourceDefSchema = z.strictObject({
  slug: slugSchema,
  name: z.string().min(1).max(80),
  url: httpUrlSchema,
  refreshSeconds: z.number().int().min(MIN_REFRESH_SECONDS).max(MAX_REFRESH_SECONDS),
});

export type DataSourceDef = z.infer<typeof dataSourceDefSchema>;

/** A data source's value as it was fetched, and when (an RFC 3339 instant). */
export type DataValue = { value: unknown; fetchedAt: string };

export const dataValueSchema: z.ZodType<DataValue> = z.strictObject({
  value: z.unknown(),
  fetchedAt: z.iso.datetime({ offset: true }),
}) as z.ZodType<DataValue>;

export const dataValuesSchema = z.record(slugSchema, dataValueSchema);

export type DataValues = z.infer<typeof dataValuesSchema>;

/** Dot-separated keys and array indexes, such as `stock.available` or `events.0.startsAt`; empty for the whole value. */
export const dataPathSchema = z
  .string()
  .max(300)
  .regex(
    /^(?:[A-Za-z0-9_$-]+(?:\.[A-Za-z0-9_$-]+)*)?$/,
    "Keys and array indexes separated by dots, such as events.0.startsAt",
  );

/** Value of a `dataRef` field: one value of a data source, by path (`stock.available`, `events.0.startsAt`). */
export type DataRef = { source: string; path: string };

export const dataRefSchema: z.ZodType<DataRef> = z.strictObject({
  source: slugSchema,
  path: dataPathSchema,
});

export type DataPathType = "string" | "number" | "boolean" | "null" | "array" | "object";

/** A value inside a data source: its path, its JSON type and an example (an array's length). */
export type DataPath = {
  path: string;
  type: DataPathType;
  example: string | number | boolean | null;
};

const MAX_PATHS = 300;
const MAX_DEPTH = 8;
const ARRAY_ITEMS = 3;
const EXAMPLE_LENGTH = 80;
/** A key a path can name: one segment, without the dot that separates segments. */
const segmentPattern = /^[A-Za-z0-9_$-]+$/;

function typeOf(value: unknown): DataPathType {
  if (Array.isArray(value)) return "array";
  const type = typeof value;
  if (type === "string" || type === "number" || type === "boolean") return type;
  return type === "object" && value !== null ? "object" : "null";
}

/**
 * The values of a JSON document a `dataRef` can point to: every scalar, and every array
 * with its length, at most 300. Of an array, the first three items are walked. Keys a path
 * cannot name, such as one holding a dot or a space, are left out with what is under them.
 */
export function listDataPaths(value: unknown): DataPath[] {
  const paths: DataPath[] = [];
  const visit = (current: unknown, path: string, depth: number) => {
    if (paths.length >= MAX_PATHS) return;
    const type = typeOf(current);
    if (type === "object") {
      if (depth >= MAX_DEPTH) return;
      for (const [key, child] of Object.entries(current as Record<string, unknown>))
        if (segmentPattern.test(key)) visit(child, path ? `${path}.${key}` : key, depth + 1);
      return;
    }
    if (type === "array") {
      const items = current as unknown[];
      paths.push({ path, type, example: items.length });
      if (depth >= MAX_DEPTH) return;
      items.slice(0, ARRAY_ITEMS).forEach((child, index) => {
        visit(child, path ? `${path}.${index}` : String(index), depth + 1);
      });
      return;
    }
    const example =
      typeof current === "string" && current.length > EXAMPLE_LENGTH
        ? `${current.slice(0, EXAMPLE_LENGTH)}…`
        : (current as string | number | boolean | null);
    paths.push({ path, type, example });
  };
  visit(value, "", 0);
  return paths.filter((entry) => dataPathSchema.safeParse(entry.path).success);
}
