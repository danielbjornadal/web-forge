import { expect, it } from "vitest";
import { listDataPaths } from "./data";

it("leaves out keys a path cannot name", () => {
  const paths = listDataPaths({ "opening.hours": { today: "08:00" }, stock: { available: 4 } });
  expect(paths.map((entry) => entry.path)).toEqual(["stock.available"]);
});
