import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createScriptRunner, type ScriptRunner } from "./script-runner";
import type { ScriptCall, ScriptStep } from "./script-types";

const limits = { totalMs: 5000, computeMs: 300, memoryMb: 32, maxResultChars: 2000 };

/** Answers a call with its own name and input, except `refuse`, which fails. */
const echo = ({ name, input }: ScriptCall) =>
  name === "refuse"
    ? { ok: false, error: { code: "forbidden", message: "Not allowed" } }
    : { ok: true, value: { name, ...JSON.parse(input) } };

/** Runs a script to its end, answering every call; returns the last step and the calls by step. */
async function run(runner: ScriptRunner, source: string) {
  const first = await runner.start(source);
  if (!first) throw new Error("No worker is free");
  const steps: string[][] = [];
  let step: ScriptStep | null = first.step;
  while (step?.state === "paused") {
    steps.push(step.calls.map((call) => call.name));
    // In reverse, since answers go by id and not by order.
    const answers = step.calls
      .map((call) => ({ id: call.id, answer: JSON.stringify(echo(call)) }))
      .toReversed();
    step = await runner.resume(first.id, answers);
  }
  return { step, steps };
}

describe("script runner", () => {
  let runner: ScriptRunner;
  beforeAll(() => {
    runner = createScriptRunner({ workers: 1, limits });
  });
  afterAll(() => runner.close());

  it.each<{ name: string; source: string; result: unknown; steps: string[][] }>([
    {
      name: "one call after another",
      source:
        "async () => { const a = await forge.one({ x: 1 }); return forge.two({ x: a.x + 1 }); };",
      result: { name: "two", x: 2 },
      steps: [["one"], ["two"]],
    },
    {
      name: "calls at the same time",
      source:
        "async () => (await Promise.all([1, 2, 3].map((x) => forge.get({ x })))).map((r) => r.x)",
      result: [1, 2, 3],
      steps: [["get", "get", "get"]],
    },
    {
      name: "a call it does not wait for",
      source: "async () => { forge.mark({ x: 1 }); return 'done'; }",
      result: "done",
      steps: [["mark"]],
    },
    {
      name: "a refused call it catches",
      source:
        "async () => { try { await forge.refuse(); } catch (e) { return [e.code, e.message]; } }",
      result: ["forbidden", "Not allowed"],
      steps: [["refuse"]],
    },
    {
      name: "nothing but forge within reach",
      source:
        "async () => { const g = globalThis.constructor.constructor('return this')(); return ['process', 'require', 'fetch', 'setTimeout', 'WebAssembly', 'std', 'os'].filter((k) => typeof g[k] !== 'undefined'); }",
      result: [],
      steps: [],
    },
  ])("$name", async ({ source, result, steps }) => {
    const ran = await run(runner, source);
    expect(ran.step).toEqual({ state: "finished", result: JSON.stringify(result) });
    expect(ran.steps).toEqual(steps);
  });

  it.each([
    ["an endless loop after a call", "timeout", "async () => { await forge.get(); for (;;) {} }"],
    ["an endless chain of promises", "timeout", "async () => { for (;;) await null; }"],
    [
      "a built-in operation that takes too long",
      "timeout",
      "async () => { for (;;) (new Array(5e7) + '').length; }",
    ],
    [
      "memory exhaustion",
      "memory|timeout",
      "async () => { const a = []; for (;;) a.push(new Array(1e5).fill(a.length)); }",
    ],
    ["a promise nobody settles", "stuck", "async () => { await new Promise(() => {}); }"],
    ["a large result", "result_too_large", "async () => 'x'.repeat(3000)"],
    ["a refused call", "runtime_error", "async () => { await forge.refuse(); }"],
    ["a script that is no function", "runtime_error", "await forge.get()"],
    [
      "an error that reads like the interrupt",
      "runtime_error",
      "async () => { throw { name: 'InternalError', message: 'interrupted' }; }",
    ],
  ])("%s ends with %s and frees the worker", async (_name, codes, source) => {
    const { step } = await run(runner, source);
    expect(step).toMatchObject({ state: "failed" });
    if (step?.state === "failed") expect(codes.split("|")).toContain(step.code);
    expect((await run(runner, "async () => 1")).step).toEqual({ state: "finished", result: "1" });
  });
});

it("goes on with a script that waited longer than it may compute", async () => {
  const runner = createScriptRunner({ workers: 1, limits: { ...limits, computeMs: 100 } });
  const paused = await runner.start("async () => (await forge.get()).x");
  await new Promise((resolve) => setTimeout(resolve, 250));
  const answers = [{ id: 1, answer: JSON.stringify({ ok: true, value: { x: 7 } }) }];
  expect(await runner.resume(paused?.id ?? "", answers)).toEqual({
    state: "finished",
    result: "7",
  });
  await runner.close();
});

it("frees the worker of a script nobody answers once its time is up", async () => {
  const runner = createScriptRunner({ workers: 1, limits: { ...limits, totalMs: 400 } });
  const waiting = await runner.start("async () => forge.get()");
  expect(waiting?.step.state).toBe("paused");
  expect(await runner.start("async () => 1")).toBeNull();
  await expect
    .poll(() => runner.start("async () => 1"), { timeout: 3000 })
    .toMatchObject({
      step: { state: "finished", result: "1" },
    });
  expect(await runner.resume(waiting?.id ?? "", [])).toBeNull();
  await runner.close();
});
