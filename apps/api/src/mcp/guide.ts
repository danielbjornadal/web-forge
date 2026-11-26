import { readFileSync } from "node:fs";

/**
 * The authoring guide agents read with `forge_get_guide`. It sits beside this module in
 * development and beside `main.js` in the build, which copies it there.
 */
export const authoringGuide = readFileSync(new URL("./guide.md", import.meta.url), "utf8");
