import { expect, it } from "vitest";
import { fakeTransport, testDataFetcher } from "../../../test/support";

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
