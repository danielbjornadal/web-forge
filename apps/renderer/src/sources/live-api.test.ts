import type { SiteDocument } from "@forge/schema";
import { pino } from "pino";
import { expect, it } from "vitest";
import type { RendererSite } from "../sources";
import { createApiLiveSource } from "./live-api";

const site: RendererSite = {
  id: "site-1",
  slug: "elden",
  status: "claimed",
  previewToken: "abcd2345",
  publishedSnapshotId: "snapshot-1",
  liveAt: new Date("2026-12-01T10:00:00Z"),
};
const document = {
  dataSources: [
    { slug: "bookings", name: "Bookings", url: "https://bookings.example/api", refreshSeconds: 60 },
  ],
} as SiteDocument;
const answer = {
  data: { bookings: { value: { available_today: 47 }, fetchedAt: "2026-12-03T14:30:07Z" } },
  rendered: { availability: "<section>47</section>" },
  maxAgeSeconds: 60,
};

const source = (fetch: typeof globalThis.fetch) =>
  createApiLiveSource({
    apiUrl: "http://api.test",
    token: "internal-token",
    logger: pino({ level: "silent" }),
    waitMs: 50,
    fetch,
  });

it("serves the page as published while the first load is slow, and the overlay once it is in", async () => {
  let release = () => {};
  const live = source(
    () =>
      new Promise((resolve) => {
        release = () => resolve(Response.json(answer));
      }),
  );
  expect(await live.overlay(site, document)).toBeNull();
  release();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(await live.overlay(site, document)).toEqual({
    data: answer.data,
    rendered: answer.rendered,
  });
});

it.each([
  ["a refusal", async () => new Response("{}", { status: 503 })],
  ["an unexpected answer", async () => Response.json({ rendered: "<script>" })],
  ["an unreachable API", async () => Promise.reject(new TypeError("fetch failed"))],
])("serves the page as published after %s", async (_name, fetch) => {
  const live = source(fetch as typeof globalThis.fetch);
  expect(await live.overlay(site, document)).toBeNull();
});
