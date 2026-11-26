import { expect, it } from "vitest";
import { AppError } from "../errors";
import { cloudflareCustomHostnames } from "./cloudflare";

const settings = {
  apiToken: "token",
  zoneId: "0".repeat(32),
  cnameTarget: "customers.sites.test",
  apiBase: "https://cloudflare.test/client/v4",
  timeoutMs: 50,
};

const answer = (status: number, body: unknown) => async () =>
  new Response(JSON.stringify(body), { status });

it.each<[string, typeof fetch, string]>([
  [
    "a hostname already on the zone",
    answer(409, {
      success: false,
      errors: [{ code: 1406, message: "Duplicate custom hostname found." }],
    }),
    "conflict:hostname_on_zone",
  ],
  [
    "a refused token",
    answer(403, { success: false, errors: [{ code: 10000, message: "Authentication error" }] }),
    "cloudflare_failed:unauthorized",
  ],
  [
    "a full zone",
    answer(400, {
      success: false,
      errors: [{ code: 1414, message: "Custom hostname quota exceeded" }],
    }),
    "cloudflare_failed:quota",
  ],
  [
    "an invalid hostname",
    answer(400, { success: false, errors: [{ code: 1409, message: "Invalid custom hostname" }] }),
    "invalid_hostname:refused_by_cloudflare",
  ],
  ["a server error", answer(502, "Bad gateway"), "cloudflare_failed:error"],
  [
    "no answer in time",
    (_url, init) =>
      new Promise((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
      ),
    "cloudflare_failed:timeout",
  ],
])(
  "creating a custom hostname when Cloudflare answers %s fails with %s",
  async (_name, fetchImpl, expected) => {
    const outcome = await cloudflareCustomHostnames(settings, fetchImpl)
      .create("www.bakeri.no")
      .then(
        () => "ok",
        (error: unknown) =>
          error instanceof AppError
            ? `${error.code}:${(error.details as { reason: string }).reason}`
            : error,
      );
    expect(outcome).toBe(expected);
  },
);
