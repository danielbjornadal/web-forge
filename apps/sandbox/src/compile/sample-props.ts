import {
  type DataRef,
  type DataValue,
  type FieldDef,
  type Fields,
  listDataPaths,
  type MediaRef,
} from "@forge/schema";

export const SAMPLE_PAGE_ID = "sample-page";
export const SAMPLE_IMAGE_ID = "sample-image";
export const SAMPLE_FILE_ID = "sample-file";

/** The media the sample props refer to. */
export const sampleMedia: Record<string, MediaRef> = {
  [SAMPLE_IMAGE_ID]: {
    id: SAMPLE_IMAGE_ID,
    kind: "image",
    mime: "image/jpeg",
    width: 1600,
    height: 900,
    alt: "Sample image",
    variants: [
      {
        format: "webp",
        width: 800,
        height: 450,
        byteSize: 40_000,
        storageKey: "sites/sample/media/sample-image/w800.webp",
      },
      {
        format: "jpeg",
        width: 800,
        height: 450,
        byteSize: 60_000,
        storageKey: "sites/sample/media/sample-image/w800.jpeg",
      },
    ],
  },
  [SAMPLE_FILE_ID]: {
    id: SAMPLE_FILE_ID,
    kind: "document",
    mime: "application/pdf",
    filename: "sample.pdf",
    byteSize: 120_000,
  },
};

export const samplePages: Record<string, string> = { [SAMPLE_PAGE_ID]: "/" };

export const SAMPLE_DATA_SOURCE = "sample";

/**
 * The data of the test render and the binding of its `dataRef` fields: the first scalar of
 * the first data source given, or a sample source holding `{ "value": 42 }` when none has one.
 */
export function sampleData(
  data: Record<string, DataValue>,
  now: Date,
): { data: Record<string, DataValue>; ref: DataRef } {
  for (const [source, entry] of Object.entries(data)) {
    const scalar = listDataPaths(entry.value).find(
      (p) => p.type !== "array" && p.type !== "object",
    );
    if (scalar) return { data, ref: { source, path: scalar.path } };
  }
  const ref = { source: SAMPLE_DATA_SOURCE, path: "value" };
  if (Object.hasOwn(data, SAMPLE_DATA_SOURCE)) return { data, ref };
  return {
    data: { ...data, [SAMPLE_DATA_SOURCE]: { value: { value: 42 }, fetchedAt: now.toISOString() } },
    ref,
  };
}

const LIST_ITEMS = 3;
/**
 * The most values the sample props hold. Lists in groups of up to 40 fields each multiply
 * over five levels, and the props are built on the main thread: past the budget, lists get
 * no further items.
 */
const MAX_SAMPLE_VALUES = 2_000;

type Budget = { left: number };

function sampleText(def: { label: string; maxLength?: number }, index: number): string {
  const text = index > 0 ? `${def.label} ${index}` : def.label;
  return def.maxLength !== undefined ? text.slice(0, def.maxLength) : text;
}

function sampleNumber(def: Extract<FieldDef, { kind: "number" }>, index: number): number {
  let value = 42 + index;
  if (def.min !== undefined) value = Math.max(value, def.min);
  if (def.max !== undefined) value = Math.min(value, def.max);
  return def.integer ? Math.round(value) : value;
}

function sampleValue(def: FieldDef, index: number, ref: DataRef, budget: Budget): unknown {
  budget.left -= 1;
  if (def.default !== undefined) return structuredClone(def.default);
  switch (def.kind) {
    case "text":
      return sampleText(def, index);
    case "richText":
      return {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: sampleText(def, index) }] }],
      };
    case "image":
      return { mediaId: SAMPLE_IMAGE_ID, alt: sampleText(def, index) };
    case "file":
      return { mediaId: SAMPLE_FILE_ID };
    case "link":
      return { type: "page", pageId: SAMPLE_PAGE_ID, label: sampleText(def, index) };
    case "number":
      return sampleNumber(def, index);
    case "boolean":
      return true;
    case "select":
      return def.options[index % def.options.length]?.value;
    case "colour":
      return "#1f4e79";
    case "collectionRef":
      return "sample-collection";
    case "dataRef":
      return ref;
    case "list": {
      let count = Math.max(def.minItems ?? 0, LIST_ITEMS);
      if (def.maxItems !== undefined) count = Math.min(count, def.maxItems);
      const items: unknown[] = [];
      for (let i = 0; i < count && budget.left > 0; i++)
        items.push(sampleValue(def.of, i + 1, ref, budget));
      return items;
    }
    case "group":
      return sampleOf(def.fields, index, ref, budget);
  }
}

function sampleOf(
  fields: Fields,
  index: number,
  ref: DataRef,
  budget: Budget,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields).map(([name, def]) => [name, sampleValue(def, index, ref, budget)]),
  );
}

/**
 * Props for the test render of a section: every field filled in, with its
 * default or a plausible value of its kind, and `dataRef` fields with `ref`. List items
 * are numbered, so keys built from their text are unique.
 */
export function sampleProps(fields: Fields, ref: DataRef): Record<string, unknown> {
  return sampleOf(fields, 0, ref, { left: MAX_SAMPLE_VALUES });
}
