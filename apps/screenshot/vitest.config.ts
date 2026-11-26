import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "screenshot",
    include: ["src/**/*.test.ts"],
    // The browser test launches Chromium; one file at a time keeps memory use down.
    fileParallelism: false,
  },
});
