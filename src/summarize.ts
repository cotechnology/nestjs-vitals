import {
  ERROR,
  EVENT_LOOP_DELAY,
  FAILED_JOB,
  JOB,
  REQUEST,
  SLOW_JOB,
  SLOW_OUTGOING,
  SLOW_QUERY,
  SLOW_REQUEST,
  SLOW_USER_REQUEST,
  USER_REQUEST,
} from './recorders/measurements.js';
import type { Vitals } from './Vitals.js';
import type { TopRow } from './VitalsStorage.js';
import { bucketsOf, type VitalsWindow } from './windows.js';

export interface SummaryQuery {
  readonly window: VitalsWindow;
  /** Order of the slow ones: the most often slow (`count`) or the longest running (`longest`) on top. */
  readonly order?: 'count' | 'longest';
  /** The most rows in each list. */
  readonly limit?: number;
}

export interface Slowness {
  readonly count: number;
  /** Milliseconds. */
  readonly average: number;
  readonly longest: number;
  readonly lastAt: Date;
  /** How many times per slot; in the same order as `slots`. */
  readonly counts: readonly number[];
}

export interface SummarySlot {
  readonly slowRequests: number;
  /** Milliseconds of the longest request; null if there was no slow request. */
  readonly longest: number | null;
  /** All requests that matched a route, signed in or not; the slow ones are among them. */
  readonly requests: number;
}

export interface QueueSummary {
  readonly name: string;
  readonly finished: number;
  /** Jobs that used up all their attempts. */
  readonly failed: number;
  readonly finishedCounts: readonly number[];
  readonly failedCounts: readonly number[];
}

export interface ErrorSummary {
  /** The error's name: `TypeError`. */
  readonly name: string;
  /** The file and line it was thrown from; null if not found. */
  readonly location: string | null;
  readonly count: number;
  readonly lastAt: Date;
  readonly counts: readonly number[];
}

export interface ProcessSummary {
  readonly name: string;
  /** The longest stall in the window, in milliseconds. */
  readonly longest: number;
  /** Average of the measurements, in milliseconds. */
  readonly average: number;
  /** The longest stall per slot; zero if nothing was measured. */
  readonly delays: readonly number[];
}

export interface UserSummary {
  /** The id returned by the `userOf` of `recordRequests`. */
  readonly id: string;
  readonly requests: number;
}

export interface VitalsSummary {
  /** false: measuring is off; what is shown are earlier measurements. */
  readonly measuring: boolean;
  readonly slowAfterMs: number;
  /** Start of the first slot. */
  readonly from: Date;
  readonly slotSeconds: number;
  /** Oldest first; empty slots are included. */
  readonly slots: readonly SummarySlot[];
  readonly slowRequests: readonly (Slowness & { readonly method: string; readonly route: string })[];
  readonly slowQueries: readonly (Slowness & { readonly sql: string; readonly source: string | null })[];
  readonly slowJobs: readonly (Slowness & { readonly queue: string; readonly name: string })[];
  readonly slowOutgoing: readonly (Slowness & { readonly method: string; readonly url: string })[];
  /** Those with failed jobs on top. */
  readonly queues: readonly QueueSummary[];
  readonly errors: readonly ErrorSummary[];
  /** The one that stalled the most on top. */
  readonly processes: readonly ProcessSummary[];
  readonly users: readonly UserSummary[];
  /** Those who experience the slowness the most; `requests` is only their slow requests. */
  readonly slowUsers: readonly UserSummary[];
}

const DEFAULT_LIMIT = 10;
/** Queues are few; all of them are shown. The limit only guards against an unexpected growth in their number. */
const QUEUE_LIMIT = 50;

/**
 * All measurements of one window, in the shape a dashboard draws. Both the package's dashboard and the application's
 * own dashboard read this.
 */
export async function summarize(
  vitals: Vitals,
  { window, order = 'count', limit = DEFAULT_LIMIT }: SummaryQuery,
): Promise<VitalsSummary> {
  const buckets = bucketsOf(window, Date.now());
  const [first = 0, second = 0] = buckets;
  const top = (type: string, orderBy: 'count' | 'max' = 'count', most = limit) =>
    vitals.top({ type, window, orderBy, limit: most });
  /** The rows' count (or largest value) slot by slot; a slot with no measurement is zero. */
  const series = async (type: string, rows: readonly TopRow[], value: 'count' | 'max' = 'count') => {
    const found = await vitals.series({ type, window, keys: rows.map(({ key }) => key) });
    const byKey = Map.groupBy(found, ({ key }) => key);

    return (key: string): number[] => {
      const at = new Map(byKey.get(key)?.map((row) => [row.bucket, row[value]]));

      return buckets.map((bucket) => at.get(bucket) ?? 0);
    };
  };
  const slowest = async (type: string) => {
    const rows = await top(type, order === 'longest' ? 'max' : 'count');
    const countsOf = await series(type, rows);

    return rows.map(({ key, count, average, max, lastAt }) => ({
      key,
      count,
      average,
      longest: max,
      lastAt: new Date(lastAt),
      counts: countsOf(key),
    }));
  };
  const users = async (type: string) =>
    (await top(type)).map(({ key, count }) => ({ id: key, requests: count }));

  const slow = new Map((await vitals.totals({ type: SLOW_REQUEST, window })).map((row) => [row.bucket, row]));
  const all = new Map((await vitals.totals({ type: REQUEST, window })).map((row) => [row.bucket, row]));
  const [finished, failed] = [
    await top(JOB, 'count', QUEUE_LIMIT),
    await top(FAILED_JOB, 'count', QUEUE_LIMIT),
  ];
  const [finishedAt, failedAt] = [await series(JOB, finished), await series(FAILED_JOB, failed)];
  const countOf = (rows: readonly TopRow[], name: string) => rows.find(({ key }) => key === name)?.count ?? 0;
  const errors = await top(ERROR);
  const errorsAt = await series(ERROR, errors);
  const processes = await top(EVENT_LOOP_DELAY, 'max');
  const delaysAt = await series(EVENT_LOOP_DELAY, processes, 'max');

  return {
    measuring: vitals.enabled,
    slowAfterMs: vitals.slowAfterMs,
    from: new Date(first * 1_000),
    slotSeconds: second - first,
    slots: buckets.map((bucket) => ({
      slowRequests: slow.get(bucket)?.count ?? 0,
      longest: slow.get(bucket)?.max ?? null,
      requests: all.get(bucket)?.count ?? 0,
    })),
    slowRequests: (await slowest(SLOW_REQUEST)).map(({ key, ...slowness }) => {
      const [method, route] = split(key, ' ');

      return { method, route, ...slowness };
    }),
    slowQueries: (await slowest(SLOW_QUERY)).map(({ key, ...slowness }) => {
      const [source, sql] = split(key, '\n');

      return { source: source || null, sql, ...slowness };
    }),
    slowJobs: (await slowest(SLOW_JOB)).map(({ key, ...slowness }) => {
      const [queue, name] = split(key, '\n');

      return { queue, name, ...slowness };
    }),
    slowOutgoing: (await slowest(SLOW_OUTGOING)).map(({ key, ...slowness }) => {
      const [method, url] = split(key, ' ');

      return { method, url, ...slowness };
    }),
    // A queue that always fails has no finished job; it is looked up in both lists.
    queues: [...new Set([...failed, ...finished].map(({ key }) => key))]
      .map((name) => ({
        name,
        finished: countOf(finished, name),
        failed: countOf(failed, name),
        finishedCounts: finishedAt(name),
        failedCounts: failedAt(name),
      }))
      .toSorted((a, b) => b.failed - a.failed || a.name.localeCompare(b.name, 'en')),
    errors: errors.map(({ key, count, lastAt }) => {
      const [name, location] = split(key, '\n');

      return { name, location: location || null, count, lastAt: new Date(lastAt), counts: errorsAt(key) };
    }),
    processes: processes.map(({ key, max, average }) => ({
      name: key,
      longest: max,
      average,
      delays: delaysAt(key),
    })),
    users: await users(USER_REQUEST),
    slowUsers: await users(SLOW_USER_REQUEST),
  };
}

/** Splits only at the first separator; the SQL itself is split into lines too. */
function split(key: string, separator: string): [string, string] {
  const index = key.indexOf(separator);

  return index < 0 ? ['', key] : [key.slice(0, index), key.slice(index + separator.length)];
}
