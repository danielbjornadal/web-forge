/** A dependency check: resolves when the dependency answers, rejects otherwise. */
export type ReadinessCheck = (signal: AbortSignal) => Promise<void>;

export type ReadinessReport = {
  ready: boolean;
  checks: Record<string, "ok" | "failed">;
  failures: Record<string, unknown>;
};

/** Runs every check at once; each fails when it rejects or takes longer than `timeoutMs`. */
export async function checkReadiness(
  checks: Record<string, ReadinessCheck>,
  timeoutMs: number,
): Promise<ReadinessReport> {
  const entries = Object.entries(checks);
  const results = await Promise.allSettled(
    entries.map(([, check]) => {
      const signal = AbortSignal.timeout(timeoutMs);
      const timedOut = new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      return Promise.race([check(signal), timedOut]);
    }),
  );
  const report: ReadinessReport = { ready: true, checks: {}, failures: {} };
  results.forEach((result, index) => {
    const name = entries[index]?.[0] ?? `check-${index}`;
    report.checks[name] = result.status === "fulfilled" ? "ok" : "failed";
    if (result.status === "rejected") {
      report.ready = false;
      report.failures[name] = result.reason;
    }
  });
  return report;
}
