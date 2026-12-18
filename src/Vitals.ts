import { RecordBuffer } from './RecordBuffer.js';
import type { SeriesRow, TopOrder, TopRow, TotalsRow, VitalsStorage } from './VitalsStorage.js';
import { firstBucket, type VitalsWindow, WINDOWS } from './windows.js';

export interface VitalsOptions {
  readonly storage: VitalsStorage;
  /** false: hiçbir şey ölçülmez ve yazılmaz; eski ölçümler yine okunur. */
  readonly enabled?: boolean;
  readonly flushEveryMs?: number;
  /** İki yazma arasında bellekte tutulan en çok farklı satır; aşan yeni anahtar sayılmaz. */
  readonly maxBufferedKeys?: number;
}

const DEFAULT_MAX_BUFFERED_KEYS = 5_000;

/** Ölçümün tek kapısı: ölçücüler `record` çağırır, ekran `top`, `series` ve `totals` okur. */
export class Vitals {
  /** Ekran, ölçüm kapalıyken boş listeyi "sorun yok" diye göstermesin. */
  public readonly enabled: boolean;
  private readonly buffer: RecordBuffer;
  private readonly storage: VitalsStorage;

  public constructor(options: VitalsOptions) {
    this.storage = options.storage;
    this.enabled = options.enabled ?? true;
    this.buffer = new RecordBuffer(options.maxBufferedKeys ?? DEFAULT_MAX_BUFFERED_KEYS);
  }

  /** Yalnız belleğe yazar, beklemez. Süresi olmayan olayda (ör. hata sayısı) değer verilmez. */
  public record(type: string, key: string, value = 0): void {
    if (this.enabled) {
      this.buffer.add(type, key, value, Date.now());
    }
  }

  /**
   * Bellektekileri yazar ve yer kalmadığı için sayılamayanların adedini döner. Yazma hata verirse o ölçümler
   * kaybolur; yeniden denemek, veritabanı kapalıyken belleği büyütürdü.
   */
  public async flush(): Promise<number> {
    const { aggregates, dropped } = this.buffer.take();

    if (aggregates.length > 0) {
      await this.storage.store(aggregates);
    }

    return dropped;
  }

  /** Süresi dolan dilimleri siler: 1 saatlik özetin dilimi 1 saat, 7 günlüğünki 7 gün durur. */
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
