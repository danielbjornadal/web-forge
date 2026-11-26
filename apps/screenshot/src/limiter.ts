/** Thrown by `Limiter.run` when every slot is taken and the queue is full. */
export class LimiterFull extends Error {
  constructor() {
    super("Every slot is taken and the queue is full");
    this.name = "LimiterFull";
  }
}

type Waiter = { start: () => void };

/** Runs at most `concurrency` tasks at once and lets at most `queueSize` more wait. */
export class Limiter {
  #active = 0;
  readonly #waiting: Waiter[] = [];

  constructor(
    readonly concurrency: number,
    readonly queueSize: number,
  ) {}

  /** Runs `task` when a slot frees up. An aborted `signal` takes a waiting task out of the queue. */
  async run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.#acquire(signal);
    try {
      return await task();
    } finally {
      this.#release();
    }
  }

  #acquire(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (this.#active < this.concurrency) {
      this.#active++;
      return Promise.resolve();
    }
    if (this.#waiting.length >= this.queueSize) return Promise.reject(new LimiterFull());
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        const index = this.#waiting.indexOf(waiter);
        if (index !== -1) this.#waiting.splice(index, 1);
        reject(signal?.reason);
      };
      const waiter: Waiter = {
        start: () => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        },
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.#waiting.push(waiter);
    });
  }

  #release() {
    const next = this.#waiting.shift();
    if (next) next.start();
    else this.#active--;
  }
}
