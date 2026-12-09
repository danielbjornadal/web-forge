/** A least-recently-used cache bounded by the total size of its entries. */
export class SizedLruCache<V> {
  readonly #entries = new Map<string, { value: V; size: number }>();
  #total = 0;

  constructor(readonly maxSize: number) {}

  get(key: string): V | undefined {
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.value;
  }

  /** Stores the value unless it alone is larger than the cache; evicts the least recently used entries to fit. */
  set(key: string, value: V, size: number): void {
    this.delete(key);
    if (size > this.maxSize) return;
    this.#entries.set(key, { value, size });
    this.#total += size;
    for (const [oldest, entry] of this.#entries) {
      if (this.#total <= this.maxSize) break;
      this.#entries.delete(oldest);
      this.#total -= entry.size;
    }
  }

  delete(key: string): void {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    this.#total -= entry.size;
  }
}

/**
 * A cache whose entries expire `ttlMs` after they were stored, holding at most `maxEntries`
 * and, with `maxSize`, entries of at most that total size. Every `set` drops the expired
 * entries, so what has expired holds no memory however rarely its key is asked for again.
 */
export class TtlCache<V> {
  readonly #entries = new Map<string, { value: V; expires: number; size: number }>();
  #total = 0;

  constructor(
    readonly ttlMs: number,
    readonly maxEntries: number,
    readonly now: () => number = Date.now,
    readonly maxSize = Number.POSITIVE_INFINITY,
  ) {}

  get(key: string): V | undefined {
    const entry = this.#entries.get(key);
    if (!entry) return undefined;
    if (entry.expires <= this.now()) {
      this.delete(key);
      return undefined;
    }
    return entry.value;
  }

  /** Stores the value with a time to live from now; `size` counts towards `maxSize`. */
  set(key: string, value: V, size = 0): void {
    this.delete(key);
    const now = this.now();
    this.#entries.set(key, { value, expires: now + this.ttlMs, size });
    this.#total += size;
    // Entries are kept in the order they were stored, which is the order they expire in.
    for (const [oldest, entry] of this.#entries) {
      const over = this.#entries.size > this.maxEntries || this.#total > this.maxSize;
      if (!over && entry.expires > now) break;
      this.delete(oldest);
    }
  }

  delete(key: string): void {
    const entry = this.#entries.get(key);
    if (!entry) return;
    this.#entries.delete(key);
    this.#total -= entry.size;
  }
}
