import { describe, expect, it } from "vitest";
import { type Fields, f, fieldsSchema, parseFieldsDescriptor, toDescriptor } from "./fields";

const fromWire = (fields: Fields) =>
  fieldsSchema(parseFieldsDescriptor(JSON.parse(JSON.stringify(toDescriptor(fields)))));

describe("field descriptors round-trip", () => {
  const person = f.group({
    label: "Person",
    fields: { name: f.text({ label: "Name", required: true }), age: f.number({ label: "Age" }) },
  });

  it.each<[string, Fields, unknown, boolean]>([
    ["required text present", { t: f.text({ label: "T", required: true }) }, { t: "Hei" }, true],
    ["required text empty", { t: f.text({ label: "T", required: true }) }, { t: "" }, false],
    ["optional text omitted", { t: f.text({ label: "T" }) }, {}, true],
    ["single-line text with a line break", { t: f.text({ label: "T" }) }, { t: "a\nb" }, false],
    [
      "multiline text with a line break",
      { t: f.text({ label: "T", multiline: true }) },
      { t: "a\nb" },
      true,
    ],
    ["text over maxLength", { t: f.text({ label: "T", maxLength: 3 }) }, { t: "abcd" }, false],
    [
      "integer number with a fraction",
      { n: f.number({ label: "N", integer: true }) },
      { n: 1.5 },
      false,
    ],
    ["number above max", { n: f.number({ label: "N", max: 5 }) }, { n: 6 }, false],
    [
      "select value outside the options",
      { s: f.select({ label: "S", options: [{ value: "a", label: "A" }] }) },
      { s: "b" },
      false,
    ],
    ["short hex colour", { c: f.colour({ label: "C" }) }, { c: "#abc" }, true],
    ["malformed colour", { c: f.colour({ label: "C" }) }, { c: "#12345" }, false],
    ["image without media id", { i: f.image({ label: "I" }) }, { i: { alt: "x" } }, false],
    [
      "list below minItems",
      { l: f.list({ label: "L", of: person, minItems: 1 }) },
      { l: [] },
      false,
    ],
    [
      "list item missing a required field",
      { l: f.list({ label: "L", of: person }) },
      { l: [{ age: 3 }] },
      false,
    ],
    [
      "list of valid groups",
      { l: f.list({ label: "L", of: person }) },
      { l: [{ name: "Kari" }] },
      true,
    ],
    ["default fills an omitted field", { b: f.boolean({ label: "B", default: true }) }, {}, true],
    ["unknown property", { t: f.text({ label: "T" }) }, { other: 1 }, false],
  ])("%s", (_name, fields, value, valid) => {
    const declared = fieldsSchema(fields).safeParse(value);
    const wired = fromWire(fields).safeParse(value);
    expect(declared.success).toBe(valid);
    expect(wired.success).toBe(valid);
    expect(wired.data).toEqual(declared.data);
  });

  it.each<[string, unknown]>([
    [
      "a default that is not a valid value",
      { s: { kind: "select", label: "S", options: [{ value: "a", label: "A" }], default: "b" } },
    ],
    ["a field name that is not camelCase", { "my field": { kind: "text", label: "T" } }],
    ["min above max", { n: { kind: "number", label: "N", min: 5, max: 1 } }],
    ["an unknown kind", { x: { kind: "html", label: "X" } }],
    [
      "nested lists whose minItems ask for a million values",
      {
        a: {
          kind: "list",
          label: "A",
          minItems: 1000,
          of: { kind: "list", label: "B", minItems: 1000, of: { kind: "text", label: "C" } },
        },
      },
    ],
  ])("refuses a descriptor with %s", (_name, descriptor) => {
    expect(() => parseFieldsDescriptor(descriptor)).toThrow();
  });
});

describe("link and rich text values", () => {
  const schema = fieldsSchema({ link: f.link({ label: "L" }), body: f.richText({ label: "B" }) });
  const text = (marks?: unknown[]) => ({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "Hei", marks }] }],
  });

  it.each<[string, unknown, boolean]>([
    ["link to a page", { link: { type: "page", pageId: "p1", label: "Om oss" } }, true],
    [
      "link to an https address",
      { link: { type: "url", href: "https://example.no/a?b=1", label: "X" } },
      true,
    ],
    ["mailto link", { link: { type: "url", href: "mailto:post@example.no", label: "X" } }, true],
    ["tel link", { link: { type: "url", href: "tel:+47 55 12 34 56", label: "X" } }, true],
    ["javascript: link", { link: { type: "url", href: "javascript:alert(1)", label: "X" } }, false],
    ["data: link", { link: { type: "url", href: "data:text/html,<script>", label: "X" } }, false],
    [
      "protocol-relative link",
      { link: { type: "url", href: "//evil.example", label: "X" } },
      false,
    ],
    ["link without a label", { link: { type: "page", pageId: "p1" } }, false],
    ["bold and italic text", { body: text([{ type: "bold" }, { type: "italic" }]) }, true],
    [
      "page link mark",
      { body: text([{ type: "link", attrs: { type: "page", pageId: "p1", newTab: true } }]) },
      true,
    ],
    [
      "javascript: link mark",
      { body: text([{ type: "link", attrs: { type: "url", href: "javascript:alert(1)" } }]) },
      false,
    ],
    ["unknown mark", { body: text([{ type: "underline" }]) }, false],
    [
      "heading level 3",
      { body: { type: "doc", content: [{ type: "heading", attrs: { level: 3 }, content: [] }] } },
      true,
    ],
    [
      "heading level 1",
      { body: { type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [] }] } },
      false,
    ],
    [
      "nested lists",
      {
        body: {
          type: "doc",
          content: [
            {
              type: "bulletList",
              content: [
                {
                  type: "listItem",
                  content: [
                    { type: "paragraph", content: [{ type: "text", text: "a" }] },
                    {
                      type: "orderedList",
                      content: [{ type: "listItem", content: [{ type: "paragraph" }] }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      },
      true,
    ],
    [
      "raw HTML node",
      { body: { type: "doc", content: [{ type: "html", html: "<b>x</b>" }] } },
      false,
    ],
  ])("%s", (_name, value, valid) => {
    expect(schema.safeParse(value).success).toBe(valid);
  });
});
