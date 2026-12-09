import { type Fields, f } from "@forge/schema";
import { expect, it } from "vitest";
import { sampleProps } from "./sample-props";

const wide = (of: Parameters<typeof f.list>[0]["of"]) =>
  f.group({
    label: "G",
    fields: Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [`l${i}`, f.list({ label: "L", of })]),
    ),
  });

it("keeps the sample props of lists in wide groups to a bounded number of values", () => {
  const fields: Fields = { top: f.list({ label: "T", of: wide(wide(f.text({ label: "X" }))) }) };
  const json = JSON.stringify(sampleProps(fields, { source: "sample", path: "value" }));
  expect(json.match(/"X \d+"/g)?.length ?? 0).toBeLessThanOrEqual(2_000);
});
