import type { DataValue } from "@forge/schema";
import { AppError, type ErrorCode } from "../../errors";
import type { Logger } from "../../logger";
import {
  discardBody,
  type FetchResponse,
  fetchPublicUrl,
  nodeFetchTransport,
  type UrlFetchTransport,
} from "../media/fetch-url";

/** Why a data source could not be read; `reason` is machine-readable (`too_large`, `not_json`, `private_address` …). */
export type DataFetchError = { code: ErrorCode; reason: string; message: string };

/** A read of a data source: its value (the last good one when the fetch failed) and the failure, if any. */
export type DataRead = { value?: DataValue; error?: DataFetchError };

export type DataFetcher = {
  /**
   * The value of `url`, fetched again when it is older than `refreshSeconds` (or with
   * `force`). Concurrent reads of one address share a fetch. After a failure the last good
   * value comes back with the error, and the address is tried again after at most a minute.
   * `owner`, the workspace reading it, is charged for the value it keeps in memory. With
   * `waitMs`, a read of an address that has a value answers with that value when the fetch
   * takes longer; the fetch goes on and later reads get its result.
   */
  read(
    url: string,
    refreshSeconds: number,
    options?: { force?: boolean; owner?: string; waitMs?: number },
  ): Promise<DataRead>;
  /** What is known of `url` without fetching it. */
  peek(url: string): DataRead;
  /** Keeps `value` as the last good value of `url` when nothing newer is known, such as a published snapshot's. */
  remember(url: string, value: DataValue, owner?: string): void;
};

export type DataFetcherSettings = {
  timeoutMs: number;
  /** The largest answer read, in bytes. */
  maxBytes: number;
  /** Ports besides 80 and 443 that may be used. */
  extraPorts: readonly number[];
  /** Skips the private-address check; tests only. */
  allowPrivate: boolean;
};

type Entry = {
  value?: DataValue;
  /** When the value was fetched, in milliseconds since the epoch. */
  fetchedAt?: number;
  error?: DataFetchError;
  failedAt?: number;
  pending?: Promise<DataRead>;
  size: number;
  /** The workspace the entry's size counts against. */
  owner?: string;
};

const RETRY_AFTER_FAILURE_MS = 60_000;
/** Fetches running at once; more wait for a slot, so slow addresses cannot hold every connection. */
const DEFAULT_MAX_CONCURRENT = 32;
/** The fetches of one workspace running at once, so its slow addresses leave slots for the others. */
const DEFAULT_MAX_PER_OWNER = 8;
const MAX_ENTRIES = 5_000;
/** The memory the cache may hold, and what one workspace may hold of it, so it cannot push every other workspace's values out. */
const defaultLimits = { cacheBytes: 128 * 1024 * 1024, ownerBytes: 16 * 1024 * 1024 };
const headers = { "user-agent": "WebForge-Data/1", accept: "application/json" };

async function readBody(response: FetchResponse, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    const bytes = Buffer.from(chunk as Uint8Array);
    size += bytes.length;
    if (size > maxBytes) {
      discardBody(response.body);
      throw new AppError("fetch_failed", `The answer is larger than ${maxBytes} bytes`, {
        reason: "too_large",
      });
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

/** The host of an address, for logs: the path and query may carry what the owner did not mean to publish. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "invalid";
  }
}

/**
 * Reads data sources: public http(s) addresses answering JSON, vetted like media imports
 * (`fetchPublicUrl`), cached per address in memory with their last good value. At most
 * `maxConcurrent` fetches run at once, `maxPerOwner` of one workspace and one per address; the
 * others wait for a slot. The cache
 * holds at most `limits.cacheBytes`, of which one workspace at most `limits.ownerBytes`;
 * beyond either, the least recently stored entries go first.
 */
export function createDataFetcher(
  settings: DataFetcherSettings,
  options: {
    logger: Logger;
    transport?: UrlFetchTransport;
    now?: () => number;
    limits?: { cacheBytes: number; ownerBytes: number };
    maxConcurrent?: number;
    maxPerOwner?: number;
  },
): DataFetcher {
  const transport = options.transport ?? nodeFetchTransport;
  const now = options.now ?? Date.now;
  const limits = options.limits ?? defaultLimits;
  const entries = new Map<string, Entry>();
  const owners = new Map<string, number>();
  let total = 0;
  const maxConcurrent = options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT;
  const maxPerOwner = options.maxPerOwner ?? DEFAULT_MAX_PER_OWNER;
  let running = 0;
  const runningOf = new Map<string, number>();
  /** The fetches waiting for a slot, by address in order, each with the workspaces that read it. */
  const queued = new Map<
    string,
    { owners: Set<string | undefined>; start: (owner: string | undefined) => void }
  >();

  const hasSlot = (owner: string | undefined) =>
    running < maxConcurrent && (owner === undefined || (runningOf.get(owner) ?? 0) < maxPerOwner);

  const occupy = (owner: string | undefined, sign: 1 | -1) => {
    running += sign;
    if (owner === undefined) return;
    const fetches = (runningOf.get(owner) ?? 0) + sign;
    if (fetches > 0) runningOf.set(owner, fetches);
    else runningOf.delete(owner);
  };

  /** Starts the first waiting fetch that one of its readers has a slot for, on that reader's account. */
  const startNext = () => {
    for (const [url, { owners, start }] of queued)
      for (const owner of owners) {
        if (!hasSlot(owner)) continue;
        queued.delete(url);
        occupy(owner, 1);
        start(owner);
        return;
      }
  };

  /** Lets another workspace that reads a waiting address start its fetch. */
  const joinQueued = (url: string, owner: string | undefined) => {
    const waiting = queued.get(url);
    if (!waiting) return;
    waiting.owners.add(owner);
    startNext();
  };

  /** Runs `task`, the fetch of `url`, once one of its readers has a slot. */
  async function inSlot<T>(
    url: string,
    owner: string | undefined,
    task: () => Promise<T>,
  ): Promise<T> {
    let holder = owner;
    if (hasSlot(owner)) occupy(owner, 1);
    else
      holder = await new Promise<string | undefined>((start) =>
        queued.set(url, { owners: new Set([owner]), start }),
      );
    try {
      return await task();
    } finally {
      occupy(holder, -1);
      startNext();
    }
  }

  const account = (entry: Entry, sign: 1 | -1) => {
    total += sign * entry.size;
    if (entry.owner) {
      const bytes = (owners.get(entry.owner) ?? 0) + sign * entry.size;
      if (bytes > 0) owners.set(entry.owner, bytes);
      else owners.delete(entry.owner);
    }
  };

  const evict = (keep: string, over: (old: Entry) => boolean, done: () => boolean) => {
    for (const [oldest, old] of entries) {
      if (done()) return;
      if (oldest === keep || old.pending || !over(old)) continue;
      entries.delete(oldest);
      account(old, -1);
    }
  };

  const store = (url: string, entry: Entry) => {
    const previous = entries.get(url);
    if (previous) account(previous, -1);
    entries.delete(url);
    entries.set(url, entry);
    account(entry, 1);
    const owner = entry.owner;
    if (owner)
      evict(
        url,
        (old) => old.owner === owner,
        () => (owners.get(owner) ?? 0) <= limits.ownerBytes,
      );
    evict(
      url,
      () => true,
      () => entries.size <= MAX_ENTRIES && total <= limits.cacheBytes,
    );
  };

  /** The answer's value and the length of its JSON. */
  async function fetchJson(url: string): Promise<{ value: unknown; length: number }> {
    const signal = AbortSignal.timeout(settings.timeoutMs);
    let body: Buffer;
    try {
      const { response } = await fetchPublicUrl(
        url,
        transport,
        { extraPorts: settings.extraPorts, allowPrivate: settings.allowPrivate, maxRedirects: 3 },
        signal,
        headers,
      );
      body = await readBody(response, settings.maxBytes);
    } catch (error) {
      const details = (error instanceof AppError ? error.details : undefined) as
        | { reason?: string; status?: number }
        | undefined;
      if (error instanceof AppError && (error.code !== "fetch_failed" || details?.reason))
        throw error;
      const status = details?.status;
      if (signal.aborted)
        throw new AppError("fetch_failed", "The address did not answer in time", {
          reason: "timeout",
        });
      if (status !== undefined)
        throw new AppError("fetch_failed", `The address answered ${status}`, {
          reason: "status",
          status,
        });
      throw new AppError(
        "fetch_failed",
        error instanceof AppError ? error.message : "The address could not be read",
        { reason: "unreachable" },
      );
    }
    try {
      const value: unknown = JSON.parse(body.toString("utf8"));
      // Nesting too deep to be written as JSON again throws here.
      return { value, length: JSON.stringify(value).length };
    } catch {
      throw new AppError("fetch_failed", "The address did not answer with JSON", {
        reason: "not_json",
      });
    }
  }

  function toFailure(error: unknown): DataFetchError {
    if (!(error instanceof AppError)) {
      options.logger.error({ err: error }, "Data source fetch failed unexpectedly");
      return {
        code: "fetch_failed",
        reason: "unreachable",
        message: "The address could not be read",
      };
    }
    const reason = (error.details as { reason?: string } | undefined)?.reason ?? "unreachable";
    return { code: error.code, reason, message: error.message };
  }

  /** Fetches the address and stores what came of it; always settles, so the entry never stays pending. */
  async function load(
    url: string,
    previous: Entry | undefined,
    owner: string | undefined,
  ): Promise<DataRead> {
    try {
      const { value, length } = await inSlot(url, owner, () => fetchJson(url));
      const fetchedAt = now();
      const dataValue: DataValue = { value, fetchedAt: new Date(fetchedAt).toISOString() };
      store(url, {
        value: dataValue,
        fetchedAt,
        size: length + url.length,
        ...(owner && { owner }),
      });
      return { value: dataValue };
    } catch (error) {
      const problem = toFailure(error);
      options.logger.warn(
        { host: hostOf(url), code: problem.code, reason: problem.reason },
        "Data source fetch failed",
      );
      store(url, {
        ...(previous?.value && { value: previous.value, fetchedAt: previous.fetchedAt }),
        error: problem,
        failedAt: now(),
        size: previous?.value ? previous.size : url.length,
        ...(owner && { owner }),
      });
      return { ...(previous?.value && { value: previous.value }), error: problem };
    }
  }

  const known = (entry: Entry | undefined): DataRead =>
    entry
      ? { ...(entry.value && { value: entry.value }), ...(entry.error && { error: entry.error }) }
      : {};

  /** The fetch's result, or the value known before it once `waitMs` has passed. */
  const within = (
    pending: Promise<DataRead>,
    previous: Entry | undefined,
    waitMs: number | undefined,
  ): Promise<DataRead> => {
    if (waitMs === undefined || !previous?.value) return pending;
    const before = known(previous);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve(before), waitMs);
      pending.then(
        (read) => {
          clearTimeout(timer);
          resolve(read);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  };

  return {
    read(url, refreshSeconds, readOptions = {}) {
      const entry = entries.get(url);
      if (entry?.pending) {
        joinQueued(url, readOptions.owner ?? entry.owner);
        return within(entry.pending, entry, readOptions.waitMs);
      }
      const at = now();
      if (!readOptions.force && entry) {
        const fresh =
          entry.fetchedAt !== undefined &&
          entry.error === undefined &&
          at - entry.fetchedAt < refreshSeconds * 1000;
        const waiting =
          entry.failedAt !== undefined &&
          at - entry.failedAt < Math.min(refreshSeconds * 1000, RETRY_AFTER_FAILURE_MS);
        if (fresh || waiting) return Promise.resolve(known(entry));
      }
      const owner = readOptions.owner ?? entry?.owner;
      const pending = load(url, entry, owner);
      store(url, { ...(entry ?? { size: url.length }), pending, ...(owner && { owner }) });
      return within(pending, entry, readOptions.waitMs);
    },
    peek(url) {
      return known(entries.get(url));
    },
    remember(url, value, owner) {
      const entry = entries.get(url);
      if (entry?.value || entry?.pending) return;
      const fetchedAt = Date.parse(value.fetchedAt);
      store(url, {
        ...entry,
        value,
        ...(Number.isFinite(fetchedAt) && entry?.error === undefined && { fetchedAt }),
        size: JSON.stringify(value.value).length + url.length,
        ...(owner && { owner }),
      });
    },
  };
}
