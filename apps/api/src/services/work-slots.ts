import { AppError } from "../errors";

/** Who a task counts for, such as a workspace; `undefined` counts towards no owner's share. */
type Owner = string | undefined;
type Holder = { owner: Owner };

export type WorkSlots = {
  /**
   * Runs `task` once one of `owners` has a slot, on that owner's account. `owners` may grow
   * while the task waits: `startNext` then starts it when the new one has a slot.
   */
  run<T>(owners: ReadonlySet<Owner>, task: () => Promise<T>): Promise<T>;
  /** Starts the first waiting task that may run. */
  startNext(): void;
};

/**
 * Holds work of one kind to `max` tasks at once, `perOwner` of them for one owner, so no
 * owner keeps the others out. The rest wait in order; beyond `maxWaiting` in all, or
 * `maxWaitingPerOwner` of the task's owners, a task is refused with `rate_limited`. In
 * memory, per API process.
 */
export function workSlots(options: {
  max: number;
  perOwner?: number;
  maxWaiting?: number;
  maxWaitingPerOwner?: number;
}): WorkSlots {
  const { max, perOwner = max, maxWaiting = Number.POSITIVE_INFINITY } = options;
  const { maxWaitingPerOwner = maxWaiting } = options;
  let running = 0;
  const runningOf = new Map<string, number>();
  const waiting: { owners: ReadonlySet<Owner>; start: (holder: Holder) => void }[] = [];

  const holderAmong = (owners: ReadonlySet<Owner>): Holder | null => {
    if (running >= max) return null;
    for (const owner of owners)
      if (owner === undefined || (runningOf.get(owner) ?? 0) < perOwner) return { owner };
    return null;
  };

  const occupy = ({ owner }: Holder, sign: 1 | -1) => {
    running += sign;
    if (owner === undefined) return;
    const tasks = (runningOf.get(owner) ?? 0) + sign;
    if (tasks > 0) runningOf.set(owner, tasks);
    else runningOf.delete(owner);
  };

  const mayWait = (owners: ReadonlySet<Owner>) =>
    waiting.length < maxWaiting &&
    waiting.filter((other) => [...owners].some((owner) => other.owners.has(owner))).length <
      maxWaitingPerOwner;

  const startNext = () => {
    for (const [index, { owners, start }] of waiting.entries()) {
      const holder = holderAmong(owners);
      if (!holder) continue;
      waiting.splice(index, 1);
      occupy(holder, 1);
      start(holder);
      return;
    }
  };

  return {
    startNext,
    async run(owners, task) {
      let holder = holderAmong(owners);
      if (holder) occupy(holder, 1);
      else if (!mayWait(owners))
        throw new AppError("rate_limited", "Too much work of this kind is waiting; try again", {
          reason: "busy",
          retryAfterSeconds: 10,
        });
      else holder = await new Promise<Holder>((start) => waiting.push({ owners, start }));
      try {
        return await task();
      } finally {
        occupy(holder, -1);
        startNext();
      }
    },
  };
}
