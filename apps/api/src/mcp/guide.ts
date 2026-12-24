import { readFileSync } from "node:fs";

const read = (name: string) => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

/**
 * The guides agents read with `forge_get_guide`, one for each of its topics.
 * They sit beside this module in development and beside `main.js` in the build, which
 * copies them there.
 */
export const authoringGuide = read("guide.md");

export const customSectionGuide = read("custom-section-guide.md");
