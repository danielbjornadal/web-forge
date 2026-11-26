import { defaultThemeTokens, type ThemeTokens } from "@forge/schema";
import { expect, it } from "vitest";
import { themeContrast } from "./contrast";

it.each<[string, Partial<ThemeTokens["colours"]>, string[]]>([
  ["the default theme", {}, []],
  [
    "light grey text",
    { text: "#9ca3af" },
    ["textOnBackground", "textOnSurface", "accentButtonText"],
  ],
  ["white button text on a yellow main colour", { primary: "#facc15" }, ["buttonText"]],
  ["a three-digit hex code", { muted: "#aaa" }, ["mutedOnBackground"]],
])("warns about the colour pairs below WCAG AA for %s", (_name, colours, failing) => {
  const result = themeContrast({ ...defaultThemeTokens.colours, ...colours });
  expect(result.filter((pair) => !pair.passes).map((pair) => pair.id)).toEqual(failing);
});
