import { afterEach, expect, it, vi } from "vitest";
import { checkReadiness, type ReadinessCheck } from "./readiness";

afterEach(() => {
  vi.useRealTimers();
});

it("fails a check that outlasts its timeout, aborts it and absorbs its late rejection", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  try {
    let aborted = false;
    const late: ReadinessCheck = (signal) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          aborted = true;
        });
        setTimeout(() => reject(new Error("late")), 200);
      });

    const report = checkReadiness({ database: late }, 100);
    await vi.advanceTimersByTimeAsync(100);
    expect(await report).toMatchObject({ ready: false, checks: { database: "failed" } });
    expect(aborted).toBe(true);

    await vi.advanceTimersByTimeAsync(100);
    await new Promise((resolve) => setImmediate(resolve));
    expect(unhandled).not.toHaveBeenCalled();
  } finally {
    process.off("unhandledRejection", unhandled);
  }
});
