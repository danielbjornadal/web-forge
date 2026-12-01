import { pino } from "pino";
import { describe, expect, it, vi } from "vitest";
import { parseAllowedPrefixes } from "../allow-list";
import { createApp } from "../app";
import { type CaptureResult, type Shooter, viewports } from "../shooter";

const TOKEN = "a-test-token-that-is-long-enough-1234";
const PAGE = "http://preview.test/_preview/abc/";

const result: CaptureResult = {
  image: Buffer.from([1, 2, 3]),
  width: 780,
  height: 2000,
  truncated: true,
  pendingImages: 2,
  blockedRequests: ["https://tracker.example/pixel.gif"],
};

function fakeShooter(capture: Shooter["capture"] = async () => result): Shooter {
  return { capture: vi.fn(capture), check: async () => {}, close: async () => {} };
}

function setup(shooter: Shooter, limits = { concurrency: 2, queueSize: 8 }) {
  const app = createApp({
    config: {
      token: TOKEN,
      allowedPrefixes: parseAllowedPrefixes("http://preview.test/_preview/"),
      sharedPaths: ["/_forge/assets/"],
      timeoutMs: 15_000,
      ...limits,
    },
    shooter,
    logger: pino({ level: "silent" }),
  });
  const post = (body: unknown, authorization: string | null = `Bearer ${TOKEN}`) =>
    app.request("/v1/screenshots", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(authorization === null ? {} : { authorization }),
      },
      body: JSON.stringify(body),
    });
  return { post };
}

describe("POST /v1/screenshots", () => {
  it.each([
    {
      name: "no token",
      authorization: null,
      body: { url: PAGE },
      status: 401,
      code: "unauthorized",
    },
    {
      name: "a wrong token",
      authorization: `Bearer ${TOKEN}x`,
      body: { url: PAGE },
      status: 401,
      code: "unauthorized",
    },
    {
      name: "a URL outside the prefixes",
      authorization: `Bearer ${TOKEN}`,
      body: { url: "http://preview.test/admin" },
      status: 400,
      code: "url_not_allowed",
    },
    {
      name: "a quality for png",
      authorization: `Bearer ${TOKEN}`,
      body: { url: PAGE, format: "png", quality: 50 },
      status: 400,
      code: "validation_failed",
    },
  ])("refuses $name", async ({ authorization, body, status, code }) => {
    const shooter = fakeShooter();
    const response = await setup(shooter).post(body, authorization);
    expect(response.status).toBe(status);
    expect((await response.json()).error.code).toBe(code);
    expect(shooter.capture).not.toHaveBeenCalled();
  });

  it("answers with the image and its size", async () => {
    const shooter = fakeShooter();
    const response = await setup(shooter).post({ url: PAGE, viewport: "mobile", format: "jpeg" });
    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "image/jpeg",
      "x-image-width": "780",
      "x-image-height": "2000",
      "x-truncated": "true",
      "x-pending-images": "2",
    });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(vi.mocked(shooter.capture).mock.calls[0]?.[0]).toMatchObject({
      viewport: viewports.mobile,
      fullPage: true,
    });
  });

  it("answers busy with Retry-After when every slot and the queue are taken", async () => {
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    const { promise: started, resolve: start } = Promise.withResolvers<void>();
    const shooter = fakeShooter(async () => {
      start();
      await released;
      return result;
    });
    const { post } = setup(shooter, { concurrency: 1, queueSize: 1 });

    const running = post({ url: PAGE });
    await started;
    const queued = post({ url: PAGE });
    const refused = await post({ url: PAGE });

    expect(refused.status).toBe(503);
    expect(refused.headers.get("retry-after")).toBe("15");
    expect((await refused.json()).error.code).toBe("busy");
    release();
    expect((await running).status).toBe(200);
    expect((await queued).status).toBe(200);
  });
});
