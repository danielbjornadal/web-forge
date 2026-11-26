import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "sections",
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
