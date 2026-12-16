import { expect, it } from "vitest";
import { type KnownFields, rowsToFields } from "./key-value-input";

const known: KnownFields = [{ key: "Plan Tier", values: ["Pluss", "Standard"] }];

it.each([
  {
    what: "trims and leaves out blank rows",
    rows: [
      { key: " Plan Tier ", value: " Pluss " },
      { key: " ", value: "" },
    ],
    fields: { "Plan Tier": "Pluss" },
    invalid: [],
  },
  {
    what: "takes the known spelling of an edited key and its value",
    rows: [{ key: "plan tier", value: "pluss", edited: true }],
    fields: { "Plan Tier": "Pluss" },
    invalid: [],
  },
  {
    what: "keeps the spelling of a row the user did not edit",
    rows: [{ key: "plan tier", value: "pluss" }],
    fields: { "plan tier": "pluss" },
    invalid: [],
  },
  {
    what: "marks a key without a value and a value without a key",
    rows: [
      { key: "Plan Tier", value: "" },
      { key: "", value: "Pluss" },
    ],
    fields: {},
    invalid: [0, 1],
  },
  {
    what: "marks a key an earlier row holds, ignoring case",
    rows: [
      { key: "Plan Tier", value: "Pluss" },
      { key: "PLAN TIER", value: "Standard" },
    ],
    fields: { "Plan Tier": "Pluss" },
    invalid: [1],
  },
])("$what", ({ rows, fields, invalid }) => {
  expect(rowsToFields(rows, known)).toEqual({ fields, invalid });
});
