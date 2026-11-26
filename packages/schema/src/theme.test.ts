import { describe, expect, it } from "vitest";
import { defaultThemeTokens, type ThemeTokens, themeToCss } from "./theme";

const withPrimary = (primary: string) =>
  ({
    ...defaultThemeTokens,
    colours: { ...defaultThemeTokens.colours, primary },
  }) as ThemeTokens;

describe("themeToCss", () => {
  it.each([
    ":root",
    ".site",
    "#preview",
    "html[data-theme]",
    '[data-theme="dark mode"]',
    "body > main .theme, :root",
  ])("accepts the selector %s", (selector) => {
    expect(themeToCss(defaultThemeTokens, selector)).toMatch(/^.+ \{\n/);
  });

  it.each([
    ":root{} body",
    ":root; color: red",
    "</style><script>",
    "@media print",
    "/* x */ :root",
    '[data-theme="x" ] { }',
    '[data-theme="dark]',
    "a\n{",
    ":not(.x)",
    "",
  ])("rejects the selector %j", (selector) => {
    expect(() => themeToCss(defaultThemeTokens, selector)).toThrow();
  });

  it("rejects token values that the type does not hold", () => {
    expect(() => themeToCss(withPrimary("#fff; } body { color: red"))).toThrow();
  });
});
