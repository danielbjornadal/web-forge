import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { engineContext } from "../render";
import { wrapBundle } from "./bundle-format";
import { createRenderPool, type RenderPool } from "./pool";
import { buildPrelude } from "./prelude";

const contextJson = JSON.stringify(
  engineContext(
    { locale: "nb-NO", mode: "published", sectionId: "s1", pages: {}, media: {} },
    new Date("2026-11-26T12:00:00Z"),
  ),
);

/** A bundle whose module body is `body`, written as esbuild's CommonJS output would be. */
const section = (body: string) =>
  wrapBundle(`const { jsx } = require("react/jsx-runtime");
const kit = require("@forge/kit");
${body}`);

const good = section(
  `exports.default = (p) => jsx(kit.Container, { children: jsx("p", { children: p.name + " " + kit.formatPrice(49.5, "nb-NO") }) });`,
);
const goodResult = {
  ok: true,
  html: '<div class="mx-auto w-full px-5 sm:px-8 max-w-6xl"><p>Ada kr\u00a049,50</p></div>',
  removed: [],
};

const probes = `{
  const g = globalThis.constructor.constructor("return this")();
  return [typeof process, typeof require === "function" ? Object.keys(require("@forge/kit")).length > 0 : "none",
    typeof g.process, typeof g.require, typeof g.fetch, typeof g.setTimeout, typeof g.WebAssembly,
    (() => { try { const p = Function("return import('fs')")(); return typeof p.then; } catch (e) { return "throws"; } })()].join(",");
}`;

/** A resource hog may hit the deadline before the memory limit on a slow machine; both stop it. */
const exhausted = "memory|timeout";

const hostile: Array<[name: string, expected: string, body: string, message?: RegExp]> = [
  ["infinite loop in render", "timeout", "exports.default = () => { for (;;) {} };"],
  ["infinite loop at top level", "timeout", "for (;;) {} exports.default = () => null;"],
  [
    "new Array(5e7) + ''",
    "timeout",
    "exports.default = () => jsx('p', { children: (new Array(5e7) + '').length });",
  ],
  [
    "memory exhaustion",
    exhausted,
    "exports.default = () => { const a = []; for (;;) a.push(new Array(1e5).fill(a.length)); };",
  ],
  [
    "typed array hog",
    exhausted,
    "exports.default = () => { const a = []; for (;;) a.push(new Uint8Array(16 << 20).fill(1)); };",
  ],
  [
    "deep recursion",
    "runtime_error",
    "const f = (n) => f(n + 1) + 1; exports.default = () => jsx('p', { children: f(0) });",
    /RangeError|stack/i,
  ],
  [
    "50 MB output",
    exhausted,
    "exports.default = () => jsx('div', { children: 'x'.repeat(50 * 1024 * 1024) });",
  ],
  [
    "600 KiB output",
    "output_too_large",
    "exports.default = () => jsx('div', { children: 'x'.repeat(600 * 1024) });",
  ],
  [
    "reaching the host",
    "ok:<p>undefined,true,undefined,undefined,undefined,undefined,undefined,function</p>",
    `exports.default = () => jsx('p', { children: (() => ${probes})() });`,
  ],
  [
    "toLocaleString",
    "runtime_error",
    "exports.default = () => jsx('p', { children: (1234.5).toLocaleString('nb-NO') });",
    /Number\.prototype\.toLocaleString/,
  ],
  [
    "a component that throws",
    "runtime_error",
    "exports.default = () => { throw new Error('boom'); };",
    /^Error: boom$/,
  ],
  [
    "a thrown object whose name getter loops",
    "runtime_error",
    "exports.default = () => { throw { get name() { for (;;) {} }, message: 'm' }; };",
  ],
  ["no default export", "runtime_error", "exports.other = () => null;", /no default export/],
  [
    "markup nested 20 000 deep",
    "output_too_large",
    "exports.default = () => jsx('div', { dangerouslySetInnerHTML: { __html: '<b>'.repeat(20000) } });",
    /elements/,
  ],
  [
    "markup that takes long to sanitize",
    "timeout",
    "exports.default = () => jsx('div', { dangerouslySetInnerHTML: { __html: '<b>'.repeat(9900) + '</i>'.repeat(120000) } });",
  ],
  [
    "a thrown object that reads like the interrupt",
    "runtime_error",
    "exports.default = () => { throw { name: 'InternalError', message: 'interrupted' }; };",
  ],
];

describe("render engine", () => {
  let pool: RenderPool;

  beforeAll(async () => {
    pool = createRenderPool({
      prelude: await buildPrelude(),
      workers: 2,
      maxQueue: 8,
      recycleAfter: 1000,
      limits: { timeoutMs: 250, memoryMb: 64, maxOutputBytes: 512 * 1024 },
    });
  });

  afterAll(() => pool.close());

  const render = (bundle: string, props: object = { name: "Ada" }) =>
    pool.render({ bundle, propsJson: JSON.stringify(props), contextJson, sectionId: "s1" });

  it.each(hostile)(
    "%s ends with %s and leaves the engine healthy",
    async (_name, expected, body, message) => {
      const result = await render(section(body));
      if (expected.startsWith("ok:"))
        expect(result).toEqual({
          ok: true,
          html: expected.slice(3),
          removed: [],
        });
      else {
        expect(result.ok).toBe(false);
        if (!result.ok) expect(expected.split("|")).toContain(result.code);
        if (message && !result.ok) expect(result.message).toMatch(message);
      }
      expect(await render(good)).toEqual(goodResult);
    },
  );

  it("gives a section the data of the render context", async () => {
    const reader = section(
      "exports.default = () => jsx('p', { children: kit.useData('bookings').value.available_today + ',' + kit.useDataRef({ source: 'bookings', path: 'events.0.seats' }).value + ',' + String(kit.useData('other')) });",
    );
    const data = {
      bookings: {
        value: { available_today: 46, events: [{ seats: 7 }] },
        fetchedAt: "2026-12-03T14:30:07Z",
      },
    };
    const withData = JSON.stringify(
      engineContext(
        { locale: "nb-NO", mode: "published", sectionId: "s1", pages: {}, media: {}, data },
        new Date("2026-12-03T15:00:00Z"),
      ),
    );
    expect(
      await pool.render({
        bundle: reader,
        propsJson: "{}",
        contextJson: withData,
        sectionId: "s1",
      }),
    ).toMatchObject({ ok: true, html: "<p>46,7,undefined</p>" });
  });

  it("isolates renders from each other", async () => {
    const pollute = section(
      "Object.prototype.polluted = 'yes'; globalThis.leak = 'yes'; exports.default = () => null;",
    );
    const check = section(
      "exports.default = () => jsx('p', { children: String(({}).polluted) + ',' + String(globalThis.leak) });",
    );
    await render(pollute);
    expect(await render(check)).toMatchObject({
      ok: true,
      html: "<p>undefined,undefined</p>",
    });
  });
});

describe("render pool", () => {
  it("feeds a batch larger than the free queue into the queue without exceeding it", async () => {
    const pool = createRenderPool({
      prelude: await buildPrelude(),
      workers: 1,
      maxQueue: 2,
      recycleAfter: 1000,
      limits: { timeoutMs: 250, memoryMb: 64, maxOutputBytes: 512 * 1024 },
    });
    try {
      const request = {
        bundle: good,
        propsJson: JSON.stringify({ name: "Ada" }),
        contextJson,
        sectionId: "s1",
      };
      const batch = pool.renderBatch(Array.from({ length: 6 }, () => request));
      expect(pool.queued()).toBeLessThanOrEqual(2);
      // Three items wait in the backlog: a new render does not overtake them.
      expect(await pool.render(request)).toMatchObject({ ok: false, code: "busy" });
      expect(await batch).toEqual(Array.from({ length: 6 }, () => goodResult));
    } finally {
      await pool.close();
    }
  });
});
