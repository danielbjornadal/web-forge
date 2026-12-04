import { expect, it } from "vitest";
import { cloudflareManagedDns } from "./cloudflare-dns";

/** Cloudflare's zone list for a token that sees `eldenpool.test` only. */
const zonesApi: typeof fetch = async (input) => {
  const name = new URL(String(input)).searchParams.get("name");
  const result = name === "eldenpool.test" ? [{ id: "z1", name }] : [];
  return new Response(JSON.stringify({ success: true, result }), { status: 200 });
};

const dns = cloudflareManagedDns(
  { apiToken: "token", apiBase: "https://cloudflare.test/client/v4", target: "t.test" },
  zonesApi,
);

it.each([
  ["eldenpool.test", "eldenpool.test"],
  ["www.eldenpool.test", "eldenpool.test"],
  ["a.b.eldenpool.test", "eldenpool.test"],
  ["www.bakeri.no", null],
])("the zone of %s is %s", async (hostname, expected) => {
  expect((await dns.findZone(hostname))?.name ?? null).toBe(expected);
});
