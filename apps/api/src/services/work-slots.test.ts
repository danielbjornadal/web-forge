import { expect, it } from "vitest";
import { workSlots } from "./work-slots";

it("refuses an owner whose waiting places are taken and still queues another's work", async () => {
  const slots = workSlots({ max: 1, maxWaiting: 3, maxWaitingPerOwner: 1 });
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const done: string[] = [];
  const run = (owner: string, name: string) =>
    slots.run(new Set([owner]), async () => {
      await held;
      done.push(name);
    });
  const running = run("a", "a1");
  const queued = run("a", "a2");
  await expect(run("a", "a3")).rejects.toMatchObject({
    code: "rate_limited",
    details: { reason: "busy" },
  });
  const other = run("b", "b1");
  release();
  await Promise.all([running, queued, other]);
  expect(done).toEqual(["a1", "a2", "b1"]);
});
