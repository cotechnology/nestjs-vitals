/** Ekranda seçilen süre ve o sürenin bölündüğü dilimin saniyesi. Her süre 60 dilimdir. */
export const WINDOWS = { '1h': 60, '6h': 360, '24h': 1_440, '7d': 10_080 } as const;

export type VitalsWindow = keyof typeof WINDOWS;

/** En küçük dilim. Öbürleri bunun katıdır; bu yüzden bellekte yalnız bu tutulur. */
export const SMALLEST_BUCKET = WINDOWS['1h'];

const BUCKETS_PER_WINDOW = 60;

/** Zamanın içinde kaldığı dilimin başı (epoch saniyesi). */
export function bucketOf(milliseconds: number, bucketSeconds: number): number {
  return Math.floor(milliseconds / 1_000 / bucketSeconds) * bucketSeconds;
}

/** Sürenin bütün dilimlerinin başı, eskiden yeniye. Okunan satırda boş dilim yoktur; ekran buna göre doldurur. */
export function bucketsOf(window: VitalsWindow, now: number): number[] {
  const bucketSeconds = WINDOWS[window];
  const first = firstBucket(now, bucketSeconds);

  return Array.from({ length: BUCKETS_PER_WINDOW }, (_, index) => first + index * bucketSeconds);
}

/** Sürenin ilk dilimi; son dilim şu an dolmakta olandır. */
export function firstBucket(now: number, bucketSeconds: number): number {
  return bucketOf(now, bucketSeconds) - (BUCKETS_PER_WINDOW - 1) * bucketSeconds;
}
