import { MAX_RENDERED_SECTION_LENGTH, type SiteDocument } from "@forge/schema";
import { expect, it } from "vitest";
import { fakeSandbox, testSettings } from "../../test/support";
import {
  createRenderCache,
  MAX_RENDER_DATA_LENGTH,
  osloMidnight,
  renderCustomSections,
} from "./custom-render";

it.each([
  ["a winter day", "2026-11-26", "2026-11-25T23:00:00.000Z"],
  ["a summer day", "2026-07-01", "2026-06-30T22:00:00.000Z"],
  ["the day summer time starts", "2026-03-29", "2026-03-28T23:00:00.000Z"],
  ["the day summer time ends", "2026-10-25", "2026-10-24T22:00:00.000Z"],
])("puts midnight of %s in Norway at the right instant", (_name, date, expected) => {
  expect(new Date(osloMidnight(date)).toISOString()).toBe(expected);
});

it("leaves out the sections that would take the rendered HTML over its total limit", async () => {
  const sections = Array.from({ length: 65 }, (_, index) => ({
    id: `s${index}`,
    type: "custom:big" as const,
    props: {},
  }));
  const document: SiteDocument = {
    site: testSettings("big"),
    pages: [{ id: "home", path: "/", title: "Hjem", sections }],
    collections: [],
    items: [],
    media: [],
    customSections: [{ slug: "big", name: "Big", fields: {} }],
  };
  const html = "x".repeat(MAX_RENDERED_SECTION_LENGTH);
  const sandbox = fakeSandbox();
  sandbox.renderBatch.mockImplementation(async (items) => items.map(() => ({ ok: true, html })));

  const result = await renderCustomSections(
    { sandbox, cache: createRenderCache() },
    document,
    new Map([["big", "(bundle)"]]),
    { mode: "published", today: "2026-11-26" },
  );
  expect(Object.keys(result.document.rendered ?? {})).toHaveLength(64);
  expect(result.issues).toEqual([
    expect.objectContaining({ code: "document_too_large", path: ["pages", 0, "sections", 64] }),
  ]);
});

const documentWith = (data?: SiteDocument["data"]): SiteDocument => ({
  site: testSettings("data"),
  pages: [
    {
      id: "home",
      path: "/",
      title: "Hjem",
      sections: [{ id: "s0", type: "custom:board", props: {} }],
    },
  ],
  collections: [],
  items: [],
  media: [],
  customSections: [
    { slug: "board", name: "Board", fields: {}, dataSources: data ? Object.keys(data) : [] },
  ],
  ...(data && { data }),
});

it("refuses to send a section more data than the render limit, without calling the sandbox", async () => {
  const value = "x".repeat(MAX_RENDER_DATA_LENGTH / 2);
  const fetchedAt = "2026-11-26T08:00:00.000Z";
  const sandbox = fakeSandbox();
  const result = await renderCustomSections(
    { sandbox, cache: createRenderCache() },
    documentWith({ a: { value, fetchedAt }, b: { value, fetchedAt } }),
    new Map([["board", "(bundle)"]]),
    { mode: "published", today: "2026-11-26" },
  );
  expect(sandbox.renderBatch).not.toHaveBeenCalled();
  expect(result.issues).toEqual([expect.objectContaining({ reason: "data_too_large" })]);
});

it.each([
  { code: "worker_failed", renders: 2 },
  { code: "runtime_error", renders: 1 },
])("renders a section again after $code: $renders renders", async ({ code, renders }) => {
  const sandbox = fakeSandbox();
  sandbox.renderBatch.mockImplementation(async (items) =>
    items.map(() => ({ ok: false, code, message: "failed" })),
  );
  const runtime = { sandbox, cache: createRenderCache() };
  for (let i = 0; i < 2; i++)
    await renderCustomSections(runtime, documentWith(), new Map([["board", "(bundle)"]]), {
      mode: "published",
      today: "2026-11-26",
    });
  expect(sandbox.renderBatch).toHaveBeenCalledTimes(renders);
});
