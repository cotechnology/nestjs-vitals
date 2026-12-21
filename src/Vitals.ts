import { RecordBuffer } from './RecordBuffer.js';
import { DEFAULT_SLOW_AFTER_MS } from './recorders/measurements.js';
import type { SeriesRow, TopOrder, TopRow, TotalsRow, VitalsStorage } from './VitalsStorage.js';
import { firstBucket, type VitalsWindow, WINDOWS } from './windows.js';

export interface VitalsOptions {
  readonly storage: VitalsStorage;
  /** false: nothing is measured or stored; earlier measurements can still be read. */
  readonly enabled?: boolean;
  /**
   * A request, query, job or outgoing request that takes longer than this counts as slow. One value for all of them:
   * the process that reads the measurements may not be the one that recorded them, and it shows this value.
   */
  readonly slowAfterMs?: number;
  readonly flushEveryMs?: number;
  /** The most distinct rows kept in memory between two writes; a new key beyond that is not counted. */
  readonly maxBufferedKeys?: number;
}

const DEFAULT_MAX_BUFFERED_KEYS = 5_000;

/** The single door to measuring: recorders call `record`, the dashboard reads `top`, `series` and `totals`. */
export class Vitals {
  /** So the dashboard does not show an empty list as "all good" while measuring is off. */
  public readonly enabled: boolean;
  public readonly slowAfterMs: number;
  private readonly buffer: RecordBuffer;
  private readonly storage: VitalsStorage;

  public constructor(options: VitalsOptions) {
    this.storage = options.storage;
    this.enabled = options.enabled ?? true;
    this.slowAfterMs = options.slowAfterMs ?? DEFAULT_SLOW_AFTER_MS;
    this.buffer = new RecordBuffer(options.maxBufferedKeys ?? DEFAULT_MAX_BUFFERED_KEYS);
  }

  /** Writes only to memory and does not wait. An event with no duration (e.g. an error count) takes no value. */
  public record(type: string, key: string, value = 0): void {
    if (this.enabled) {
      this.buffer.add(type, key, value, Date.now());
    }
  }

  /**
   * Stores what is in memory and returns how many could not be counted for lack of room. If the write fails,
   * those measurements are lost; retrying would grow the memory while the database is down.
   */
  public async flush(): Promise<number> {
    const { aggregates, dropped } = this.buffer.take();

    if (aggregates.length > 0) {
      await this.storage.store(aggregates);
    }

    return dropped;
  }

  /** Deletes expired buckets: a bucket of the 1-hour summary is kept for 1 hour, one of the 7-day summary 7 days. */
  public trim(): Promise<void> {
    const now = Date.now();

    return this.storage.trim(
      Object.values(WINDOWS).map((bucketSeconds) => ({
        bucketSeconds,
        before: firstBucket(now, bucketSeconds),
      })),
    );
  }

  public top(query: {
    type: string;
    window: VitalsWindow;
    orderBy: TopOrder;
    limit: number;
  }): Promise<TopRow[]> {
    const { window, ...rest } = query;

    return this.storage.top({ ...rest, ...since(window) });
  }

  public series(query: {
    type: string;
    window: VitalsWindow;
    keys: readonly string[];
  }): Promise<SeriesRow[]> {
    const { window, ...rest } = query;

    return this.storage.series({ ...rest, ...since(window) });
  }

  public totals({ type, window }: { type: string; window: VitalsWindow }): Promise<TotalsRow[]> {
    return this.storage.totals({ type, ...since(window) });
  }
}

function since(window: VitalsWindow): { bucketSeconds: number; from: number } {
  const bucketSeconds = WINDOWS[window];

  return { bucketSeconds, from: firstBucket(Date.now(), bucketSeconds) };
}
