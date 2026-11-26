import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "sanitize",
    include: ["src/**/*.test.ts"],
  },
});
