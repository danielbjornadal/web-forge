/** A dependency check: resolves when the dependency works. The signal aborts it on timeout. */
export type ReadinessCheck = (signal: AbortSignal) => Promise<void>;

export type ReadinessReport = {
  ready: boolean;
  checks: Record<string, "ok" | "failed">;
  /** Why each failed check failed, for the logs only. */
  failures: Record<string, unknown>;
};

/** Runs every check at once, each with its own timeout. */
export async function checkReadiness(
  checks: Record<string, ReadinessCheck>,
  timeoutMs: number,
): Promise<ReadinessReport> {
  const entries = await Promise.all(
    Object.entries(checks).map(
      async ([name, check]) => [name, await runCheck(check, timeoutMs)] as const,
    ),
  );
  const report: ReadinessReport = { ready: true, checks: {}, failures: {} };
  for (const [name, error] of entries) {
    report.checks[name] = error === null ? "ok" : "failed";
    if (error !== null) {
      report.ready = false;
      report.failures[name] = error;
    }
  }
  return report;
}

/** Resolves with null when the check passes within the timeout, otherwise with why it failed. */
async function runCheck(check: ReadinessCheck, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  // Settles to a value, never rejects: a check that fails after its timeout has nobody waiting for it.
  const outcome = Promise.resolve()
    .then(() => check(controller.signal))
    .then(
      () => null,
      (error: unknown) => error ?? new Error("failed"),
    );
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<unknown>((resolve) => {
    timer = setTimeout(() => {
      const reason = new DOMException(`Timed out after ${timeoutMs} ms`, "TimeoutError");
      controller.abort(reason);
      resolve(reason);
    }, timeoutMs);
  });
  try {
    return await Promise.race([outcome, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
