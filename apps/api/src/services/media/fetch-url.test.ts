import { Readable } from "node:stream";
import { expect, it } from "vitest";
import { AppError } from "../../errors";
import {
  type FetchPolicy,
  type FetchResponse,
  fetchPublicUrl,
  type ResolvedAddress,
  type UrlFetchTransport,
} from "./fetch-url";

const dns: Record<string, ResolvedAddress[]> = {
  "public.example": [{ address: "93.184.216.34", family: 4 }],
  "internal.example": [{ address: "192.168.1.5", family: 4 }],
  "mixed.example": [
    { address: "93.184.216.34", family: 4 },
    { address: "10.0.0.7", family: 4 },
  ],
  "redirect.example": [{ address: "93.184.216.35", family: 4 }],
  "hop.example": [{ address: "93.184.216.36", family: 4 }],
};

/** A body that, like undici's, emits `error` when it is destroyed before it is read. */
const abortingBody = () =>
  new Readable({
    read() {},
    destroy(_error, callback) {
      callback(new Error("Request aborted"));
    },
  });

/** Answers from the table above; records the addresses each request was pinned to. */
function fakeTransport() {
  const connected: string[][] = [];
  const transport: UrlFetchTransport = {
    async resolve(hostname) {
      return dns[hostname] ?? [];
    },
    async request(url, addresses): Promise<FetchResponse> {
      connected.push(addresses.map((a) => a.address));
      if (url.hostname === "redirect.example")
        return {
          status: 302,
          headers: { location: "http://127.0.0.1/admin" },
          body: Readable.from([]),
        };
      if (url.hostname === "hop.example")
        return {
          status: 301,
          headers: { location: "https://public.example/logo.png" },
          body: abortingBody(),
        };
      return { status: 200, headers: {}, body: Readable.from([Buffer.from("ok")]) };
    },
  };
  return { transport, connected };
}

const policy: FetchPolicy = { extraPorts: [], allowPrivate: false, maxRedirects: 3 };

it.each([
  "http://127.0.0.1/x",
  "http://10.1.2.3/",
  "http://169.254.169.254/latest/meta-data/",
  "http://[::1]/",
  "http://[::ffff:127.0.0.1]/",
  "http://[fd00::1]/",
  "http://100.64.0.1/",
  "http://224.0.0.1/",
  "http://0.0.0.0/",
  "http://internal.example/logo.png",
  "http://mixed.example/logo.png",
  "https://redirect.example/logo.png",
  "http://public.example:8080/logo.png",
  "http://user:secret@public.example/logo.png",
  "file:///etc/passwd",
  "ftp://public.example/logo.png",
])("refuses %s without connecting to a non-public address", async (url) => {
  const { transport, connected } = fakeTransport();
  const outcome = await fetchPublicUrl(url, transport, policy, new AbortController().signal).then(
    () => "fetched",
    (error: unknown) => (error instanceof AppError ? error.code : error),
  );
  expect(outcome).toBe("url_not_allowed");
  for (const addresses of connected) expect(addresses).not.toContain("127.0.0.1");
  expect(connected.flat().every((a) => a.startsWith("93.184.216."))).toBe(true);
});

it.each([
  { start: "https://public.example/logo.png", connected: [["93.184.216.34"]] },
  { start: "https://hop.example/logo.png", connected: [["93.184.216.36"], ["93.184.216.34"]] },
])(
  "fetches $start over connections pinned to the vetted addresses",
  async ({ start, connected: expected }) => {
    const { transport, connected } = fakeTransport();
    const { url, response } = await fetchPublicUrl(
      start,
      transport,
      policy,
      new AbortController().signal,
    );
    expect(url.href).toBe("https://public.example/logo.png");
    expect(response.status).toBe(200);
    expect(connected).toEqual(expected);
  },
);
