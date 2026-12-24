import { defineFields, f } from "@forge/schema";
import { expect, it } from "vitest";
import { propsNotes, propsType } from "./props";

it("writes a field list as a type with its limits, defaults and help", () => {
  const fields = defineFields({
    heading: f.text({ label: "Heading", required: true, maxLength: 120 }),
    layout: f.select({
      label: "Layout",
      options: [
        { value: "row", label: "Row" },
        { value: "grid", label: "Grid" },
      ],
      default: "row",
    }),
    items: f.list({
      label: "Items",
      maxItems: 12,
      of: f.group({
        label: "Item",
        fields: {
          photo: f.image({ label: "Photo", help: "Square." }),
          size: f.number({ label: "Size", required: true, min: 1 }),
        },
      }),
    }),
    tags: f.list({ label: "Tags", of: f.text({ label: "Tag" }) }),
  });
  expect(propsType(fields)).toBe(
    '{ heading(120), layout?: "row" | "grid" = "row", items?: { photo?: Image, size: number(1–…) }[](0–12), tags?: string[] }',
  );
  expect(propsNotes(fields)).toEqual(["items.photo: Square."]);
});
