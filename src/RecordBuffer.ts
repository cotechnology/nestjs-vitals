import type { Aggregate } from './VitalsStorage.js';
import { bucketOf, SMALLEST_BUCKET, WINDOWS } from './windows.js';

/** So a query text carrying thousands of values does not fill up the memory and the table. */
const MAX_TEXT_LENGTH = 4_000;

export interface BufferedRecords {
  readonly aggregates: readonly Aggregate[];
  /** Measurements not counted because there was no room left in memory. */
  readonly dropped: number;
}

/**
 * Collects measurements in memory until they are stored. The same key is a single row; memory grows with variety,
 * not with the number of requests.
 */
export class RecordBuffer {
  private aggregates = new Map<string, Aggregate>();
  private dropped = 0;

  public constructor(private readonly maxKeys: number) {}

  public add(type: string, key: string, value: number, now: number): void {
    // Infinity or NaN would corrupt the bucket's sum beyond repair.
    if (!Number.isFinite(value)) {
      return;
    }

    const aggregate: Aggregate = {
      bucketSeconds: SMALLEST_BUCKET,
      bucket: bucketOf(now, SMALLEST_BUCKET),
      type: storable(type),
      key: storable(key),
      count: 1,
      sum: value,
      max: value,
      lastAt: now,
    };
    const id = identityOf(aggregate);

    if (this.aggregates.size >= this.maxKeys && !this.aggregates.has(id)) {
      this.dropped += 1;

      return;
    }

    merge(this.aggregates, id, aggregate);
  }

  /** Spreads what was collected over the buckets of every window, returns it and empties the memory. */
  public take(): BufferedRecords {
    const { aggregates, dropped } = this;
    this.aggregates = new Map();
    this.dropped = 0;

    const spread = new Map<string, Aggregate>();

    for (const aggregate of aggregates.values()) {
      for (const bucketSeconds of Object.values(WINDOWS)) {
        const bucket = bucketOf(aggregate.bucket * 1_000, bucketSeconds);
        const part = { ...aggregate, bucketSeconds, bucket };
        merge(spread, identityOf(part), part);
      }
    }

    return { aggregates: [...spread.values()], dropped };
  }
}

/** PostgreSQL does not accept \0 in text; a cut-off emoji also changes when stored and makes two keys the same. */
function storable(text: string): string {
  return text.slice(0, MAX_TEXT_LENGTH).replaceAll('\0', '').toWellFormed();
}

function identityOf({ bucketSeconds, bucket, type, key }: Aggregate): string {
  return `${bucketSeconds}\0${bucket}\0${type}\0${key}`;
}

function merge(target: Map<string, Aggregate>, id: string, added: Aggregate): void {
  const existing = target.get(id);

  target.set(id, existing ? combine(existing, added) : added);
}

export function combine(first: Aggregate, second: Aggregate): Aggregate {
  return {
    ...first,
    count: first.count + second.count,
    sum: first.sum + second.sum,
    max: Math.max(first.max, second.max),
    lastAt: Math.max(first.lastAt, second.lastAt),
  };
}
