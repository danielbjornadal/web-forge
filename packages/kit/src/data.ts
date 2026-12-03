import type { DataRef, DataValue } from "@forge/schema";
import { useRenderContext } from "./context";

/**
 * The value at `path` in a JSON value: dot-separated keys and array indexes, such as
 * `blocks.0.slotTime`; the whole value for an empty path. Only own properties are read,
 * so a path never reaches a prototype. Undefined when nothing is there.
 */
export function readDataPath(value: unknown, path: string): unknown {
  if (path === "") return value;
  let current = value;
  for (const segment of path.split(".")) {
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return undefined;
      current = current[Number(segment)];
    } else if (current !== null && typeof current === "object") {
      if (!Object.hasOwn(current, segment)) return undefined;
      current = (current as Record<string, unknown>)[segment];
    } else return undefined;
  }
  return current;
}

/** A data source of the site by slug: its value and when it was fetched; undefined when it has none. */
export function useData<T = unknown>(slug: string): { value: T; fetchedAt: string } | undefined {
  const data = useRenderContext().data;
  if (!data || !Object.hasOwn(data, slug)) return undefined;
  return data[slug] as { value: T; fetchedAt: string };
}

/** The value a `dataRef` field points to, with its source's fetch time; undefined when it has none. */
export function useDataRef(ref: DataRef | undefined): DataValue | undefined {
  const data = useRenderContext().data;
  if (!ref || !data || !Object.hasOwn(data, ref.source)) return undefined;
  const source = data[ref.source] as DataValue;
  const value = readDataPath(source.value, ref.path);
  return value === undefined ? undefined : { value, fetchedAt: source.fetchedAt };
}
