/**
 * The summary of what was measured in one bucket with the same type and key. The average is not stored; it is
 * computed from the sum and the count.
 */
export interface Aggregate {
  readonly bucketSeconds: number;
  /** Start of the bucket, in epoch seconds. */
  readonly bucket: number;
  readonly type: string;
  readonly key: string;
  readonly count: number;
  readonly sum: number;
  readonly max: number;
  /** Last measurement, in epoch milliseconds. */
  readonly lastAt: number;
}

export type TopOrder = 'count' | 'sum' | 'max' | 'average' | 'lastAt';

export interface TopQuery {
  readonly bucketSeconds: number;
  /** This bucket and later, in epoch seconds. */
  readonly from: number;
  readonly type: string;
  readonly orderBy: TopOrder;
  readonly limit: number;
}

export interface TopRow {
  readonly key: string;
  readonly count: number;
  readonly sum: number;
  readonly max: number;
  readonly average: number;
  readonly lastAt: number;
}

export interface SeriesQuery {
  readonly bucketSeconds: number;
  readonly from: number;
  readonly type: string;
  readonly keys: readonly string[];
}

export interface SeriesRow {
  readonly key: string;
  readonly bucket: number;
  readonly count: number;
  readonly sum: number;
  readonly max: number;
}

export interface TotalsQuery {
  readonly bucketSeconds: number;
  readonly from: number;
  readonly type: string;
}

export type TotalsRow = Omit<SeriesRow, 'key'>;

export interface Expiry {
  readonly bucketSeconds: number;
  /** Buckets older than this are deleted, in epoch seconds. */
  readonly before: number;
}

/**
 * Where the summaries are kept. A new database only implements this; `test/storageContract.ts` tests the same
 * behaviour on every implementation.
 */
export interface VitalsStorage {
  /**
   * Adds to an existing bucket, opens a new one otherwise. Several processes may write to the same bucket at the
   * same time. Within one call the same bucket, type and key appear once.
   */
  store(aggregates: readonly Aggregate[]): Promise<void>;

  /** Largest first; ties by key. */
  top(query: TopQuery): Promise<TopRow[]>;

  /** Ordered by key and time; a bucket with no measurement is not returned. */
  series(query: SeriesQuery): Promise<SeriesRow[]>;

  /** The total of all keys bucket by bucket, ordered by time; a bucket with no measurement is not returned. */
  totals(query: TotalsQuery): Promise<TotalsRow[]>;

  trim(expiries: readonly Expiry[]): Promise<void>;
}
