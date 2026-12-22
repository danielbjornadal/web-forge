import { pino } from "pino";
import { expect, it, vi } from "vitest";
import { fakeTransport, testDataFetcher, testDataSettings } from "../../../test/support";
import { createDataFetcher } from "./fetcher";

const url = "https://api.example/bookings/today";

function setup(body = '{"available":671}') {
  let clock = Date.parse("2026-12-03T14:00:00Z");
  const answer = { body, status: 200 };
  const fake = fakeTransport(() => answer);
  return {
    fetcher: testDataFetcher(fake.transport, () => clock),
    answer,
    requested: fake.requested,
    advance: (seconds: number) => {
      clock += seconds * 1000;
    },
  };
}

it("reuses a value within its interval and fetches it again after", async () => {
  const { fetcher, answer, requested, advance } = setup();
  expect((await fetcher.read(url, 300)).value?.value).toEqual({ available: 671 });
  advance(299);
  answer.body = '{"available":672}';
  expect((await fetcher.read(url, 300)).value?.value).toEqual({ available: 671 });
  advance(1);
  expect((await fetcher.read(url, 300)).value).toEqual({
    value: { available: 672 },
    fetchedAt: "2026-12-03T14:05:00.000Z",
  });
  expect(requested).toHaveLength(2);
});

it("keeps the last good value when a fetch fails, and waits before trying again", async () => {
  const { fetcher, answer, requested, advance } = setup();
  await fetcher.read(url, 60);
  advance(60);
  answer.status = 503;
  const failed = await fetcher.read(url, 60);
  expect(failed.value?.value).toEqual({ available: 671 });
  expect(failed.error).toMatchObject({ code: "fetch_failed", reason: "status" });
  advance(30);
  expect((await fetcher.read(url, 60)).error?.reason).toBe("status");
  expect(requested).toHaveLength(2);
});

it("answers with the last value while a slow fetch goes on, and keeps what it brings", async () => {
  let clock = Date.parse("2026-12-03T14:00:00Z");
  let body = '{"available":671}';
  let release: (() => void) | undefined;
  const { transport } = fakeTransport(() => ({ body }));
  const slow: typeof transport = {
    ...transport,
    async request(...args) {
      if (release === undefined && body.includes("672"))
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      return transport.request(...args);
    },
  };
  const fetcher = testDataFetcher(slow, () => clock);
  await fetcher.read(url, 300);
  clock += 300_000;
  body = '{"available":672}';
  expect((await fetcher.read(url, 300, { waitMs: 10 })).value?.value).toEqual({ available: 671 });
  release?.();
  await vi.waitFor(async () =>
    expect((await fetcher.read(url, 300, { waitMs: 10 })).value?.value).toEqual({
      available: 672,
    }),
  );
});

it("waits for the first fetch of an address without a value", async () => {
  const { fetcher } = setup();
  expect((await fetcher.read(url, 300, { waitMs: 0 })).value?.value).toEqual({ available: 671 });
});

it("runs at most the allowed number of fetches at once", async () => {
  let running = 0;
  let most = 0;
  const { transport } = fakeTransport(() => ({ body: "{}" }));
  const counting: typeof transport = {
    ...transport,
    async request(...args) {
      running++;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return transport.request(...args);
    },
  };
  const fetcher = createDataFetcher(testDataSettings, {
    logger: pino({ level: "silent" }),
    transport: counting,
    maxConcurrent: 2,
  });
  const reads = await Promise.all(
    [1, 2, 3, 4, 5].map((n) => fetcher.read(`https://a.example/${n}`, 300)),
  );
  expect(reads.every((read) => read.value)).toBe(true);
  expect(most).toBe(2);
});

it("fetches an address for a workspace while another waits for it behind its own slow ones", async () => {
  const { transport } = fakeTransport(() => ({ body: "{}" }));
  const slow: typeof transport = {
    ...transport,
    request: (target, ...rest) =>
      target.hostname === "slow.example"
        ? new Promise(() => {})
        : transport.request(target, ...rest),
  };
  const fetcher = createDataFetcher(testDataSettings, {
    logger: pino({ level: "silent" }),
    transport: slow,
    maxConcurrent: 3,
    maxPerOwner: 2,
  });
  for (const n of [1, 2, 3, 4]) void fetcher.read(`https://slow.example/${n}`, 300, { owner: "a" });
  void fetcher.read(url, 300, { owner: "a" });
  expect((await fetcher.read(url, 300, { owner: "b" })).value).toBeDefined();
});

it.each([
  [
    "a private address",
    "https://internal.example/bookings",
    '{"a":1}',
    "url_not_allowed",
    "private_address",
  ],
  [
    "an answer over the byte cap",
    url,
    JSON.stringify({ text: "x".repeat(300_000) }),
    "fetch_failed",
    "too_large",
  ],
  ["an answer that is no JSON", url, "<html>Not found</html>", "fetch_failed", "not_json"],
  [
    "an answer nested too deep to be stored",
    url,
    `${"[".repeat(20_000)}${"]".repeat(20_000)}`,
    "fetch_failed",
    "not_json",
  ],
])("refuses %s", async (_name, address, body, code, reason) => {
  const { fetcher } = setup(body);
  const read = await fetcher.read(address, 300);
  expect(read.value).toBeUndefined();
  expect(read.error).toMatchObject({ code, reason });
});

it("keeps another workspace's values when one workspace fills its share of the cache", async () => {
  const { transport } = fakeTransport(() => ({ body: JSON.stringify({ text: "x".repeat(60) }) }));
  const fetcher = testDataFetcher(transport, undefined, { cacheBytes: 10_000, ownerBytes: 300 });
  await fetcher.read("https://b.example/1", 300, { owner: "b" });
  for (const n of [1, 2, 3, 4]) await fetcher.read(`https://a.example/${n}`, 300, { owner: "a" });
  expect(fetcher.peek("https://b.example/1").value).toBeDefined();
  expect(fetcher.peek("https://a.example/1").value).toBeUndefined();
  expect(fetcher.peek("https://a.example/4").value).toBeDefined();
});
