/** The window picked on the dashboard and the seconds of the bucket it is divided into. Every window is 60 buckets. */
export const WINDOWS = { '1h': 60, '6h': 360, '24h': 1_440, '7d': 10_080 } as const;

export type VitalsWindow = keyof typeof WINDOWS;

/** The smallest bucket. The others are multiples of it, so only this one is kept in memory. */
export const SMALLEST_BUCKET = WINDOWS['1h'];

const BUCKETS_PER_WINDOW = 60;

/** Start of the bucket the time falls into (in epoch seconds). */
export function bucketOf(milliseconds: number, bucketSeconds: number): number {
  return Math.floor(milliseconds / 1_000 / bucketSeconds) * bucketSeconds;
}

/**
 * Start of every bucket of the window, oldest first. The rows read have no empty buckets; the dashboard fills them in
 * from this.
 */
export function bucketsOf(window: VitalsWindow, now: number): number[] {
  const bucketSeconds = WINDOWS[window];
  const first = firstBucket(now, bucketSeconds);

  return Array.from({ length: BUCKETS_PER_WINDOW }, (_, index) => first + index * bucketSeconds);
}

/** The first bucket of the window; the last bucket is the one filling up right now. */
export function firstBucket(now: number, bucketSeconds: number): number {
  return bucketOf(now, bucketSeconds) - (BUCKETS_PER_WINDOW - 1) * bucketSeconds;
}
