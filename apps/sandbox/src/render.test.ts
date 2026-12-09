import { expect, it } from "vitest";
import { sectionHtml } from "./render";

it("puts the content inside the wrapper when the section id holds the content marker", () => {
  const { html } = sectionHtml('<p class="x">Hei</p>', "forge-section-content", "published");
  expect(html).toMatch(/^<section id="forge-section-content"[^>]*>/);
  expect(html.endsWith('<p class="x">Hei</p></section>')).toBe(true);
});
