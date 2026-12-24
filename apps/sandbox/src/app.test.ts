import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { type AppDeps, createApp } from "./app";

const token = "t".repeat(40);
const busy = { ok: false, code: "busy", message: "busy" } as const;

function app(overrides: Partial<Pick<AppDeps, "pool" | "compiler">> = {}) {
  return createApp({
    token,
    logger: pino({ level: "silent" }),
    pool: {
      render: async () => ({ ok: true, html: "<p>ok</p>", removed: [] }),
      renderBatch: async (requests) =>
        requests.map(() => ({ ok: true, html: "<p>ok</p>", removed: [] })),
      ready: () => true,
    },
    compiler: { compile: async () => busy, ready: () => true },
    scripts: {
      start: async () => null,
      resume: async () => null,
      stop: () => {},
      ready: () => true,
    },
    ...overrides,
  });
}

const context = { locale: "nb-NO", mode: "published", sectionId: "s1", pages: {}, media: {} };
const renderBody = { bundle: "(function(){return {}})()", props: {}, context };

const post = (target: ReturnType<typeof app>, path: string, body: unknown, auth?: string) =>
  target.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) },
    body: JSON.stringify(body),
  });

describe("routes", () => {
  it.each([
    [undefined, 401],
    ["Bearer wrong-token", 401],
    [`Basic ${token}`, 401],
    [`Bearer ${token}`, 200],
  ])("authorization %s answers %i", async (auth, status) => {
    const response = await post(app(), "/v1/render", renderBody, auth);
    expect(response.status).toBe(status);
  });

  it.each([
    ["/v1/render", renderBody],
    ["/v1/render-batch", { items: [renderBody] }],
    ["/v1/compile", { slug: "s", source: "", fields: {} }],
    ["/v1/scripts", { source: "async () => 1" }],
  ])("%s answers 503 busy when the queue is full", async (path, body) => {
    const target = app({
      pool: {
        render: async () => busy,
        renderBatch: async (requests) => requests.map(() => busy),
        ready: () => true,
      },
    });
    const response = await post(target, path, body, `Bearer ${token}`);
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("1");
    expect(await response.json()).toMatchObject({ ok: false, code: "busy" });
  });
});
