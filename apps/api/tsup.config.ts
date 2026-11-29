import { copyFile } from "node:fs/promises";
import { defineConfig } from "tsup";

export default defineConfig({
  onSuccess: async () => {
    await copyFile("src/mcp/guide.md", "dist/guide.md");
    await copyFile("src/mcp/custom-section-guide.md", "dist/custom-section-guide.md");
  },
  entry: ["src/main.ts"],
  format: "esm",
  platform: "node",
  target: "node24",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  noExternal: [/^@forge\//],
});
