import { expect, it } from "vitest";
import { TtlCache } from "./cache";

it("keeps the entries of a TTL cache within its total size, dropping the oldest", () => {
  const cache = new TtlCache<string>(3_000, 1_000, () => 0, 100);
  cache.set("first", "a", 60);
  cache.set("second", "b", 60);
  expect(cache.get("first")).toBeUndefined();
  expect(cache.get("second")).toBe("b");
});
