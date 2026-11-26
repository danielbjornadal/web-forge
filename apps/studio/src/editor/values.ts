import type { FieldDef, Fields } from "@forge/schema";

export type Path = (string | number)[];

export const pathKey = (path: Path): string => path.join(".");

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((item, i) => deepEqual(item, b[i]));
  if (isRecord(a) && isRecord(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) if (!deepEqual(a[key], b[key])) return false;
    return true;
  }
  return false;
}

export function getAt(value: unknown, path: Path): unknown {
  let current = value;
  for (const key of path) {
    if (Array.isArray(current) && typeof key === "number") current = current[key];
    else if (isRecord(current)) current = current[String(key)];
    else return undefined;
  }
  return current;
}

/** The field a value path points into, and what is left of the path inside that field's value. */
export function fieldAt(fields: Fields, path: Path): { def: FieldDef; rest: Path } | null {
  const [name, ...tail] = path;
  const def = name === undefined ? undefined : fields[String(name)];
  if (!def) return null;
  let current: FieldDef = def;
  let rest = tail;
  for (;;) {
    if (current.kind === "list" && typeof rest[0] === "number") {
      current = current.of;
      rest = rest.slice(1);
    } else if (current.kind === "group" && rest.length > 0) {
      const child: FieldDef | undefined = current.fields[String(rest[0])];
      if (!child) return { def: current, rest };
      current = child;
      rest = rest.slice(1);
    } else return { def: current, rest };
  }
}

/**
 * Merges top-level props edited from `base` (`mine`) with what someone else stored
 * meanwhile (`theirs`). A prop both changed differently is a collision and keeps theirs.
 */
export function rebaseProps(
  base: Record<string, unknown>,
  mine: Record<string, unknown>,
  theirs: Record<string, unknown>,
): { merged: Record<string, unknown>; collisions: string[] } {
  const merged: Record<string, unknown> = {};
  const collisions: string[] = [];
  const keys = new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)]);
  for (const key of keys) {
    const mineChanged = !deepEqual(mine[key], base[key]);
    const theirsChanged = !deepEqual(theirs[key], base[key]);
    let value: unknown;
    if (mineChanged && theirsChanged && !deepEqual(mine[key], theirs[key])) {
      collisions.push(key);
      value = theirs[key];
    } else value = mineChanged ? mine[key] : theirs[key];
    if (value !== undefined) merged[key] = value;
  }
  return { merged, collisions };
}
