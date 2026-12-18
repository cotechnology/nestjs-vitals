/** Bir dilimde aynı tür ve anahtarla ölçülenlerin özeti. Ortalama saklanmaz; toplam ve adetten hesaplanır. */
export interface Aggregate {
  readonly bucketSeconds: number;
  /** Dilimin başı, epoch saniyesi. */
  readonly bucket: number;
  readonly type: string;
  readonly key: string;
  readonly count: number;
  readonly sum: number;
  readonly max: number;
  /** Son ölçüm, epoch milisaniyesi. */
  readonly lastAt: number;
}

export type TopOrder = 'count' | 'sum' | 'max' | 'average' | 'lastAt';

export interface TopQuery {
  readonly bucketSeconds: number;
  /** Bu dilim ve sonrası, epoch saniyesi. */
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
  /** Bundan eski dilimler silinir, epoch saniyesi. */
  readonly before: number;
}

/**
 * Özetlerin durduğu yer. Yeni bir veritabanı yalnız bunu uygular; `test/storageContract.ts` her uygulamada aynı
 * davranışı sınar.
 */
export interface VitalsStorage {
  /**
   * Var olan dilimin üstüne ekler, yenisini açar. Aynı dilime birkaç süreç aynı anda yazabilir. Bir çağrıda aynı
   * dilim, tür ve anahtar bir kez bulunur.
   */
  store(aggregates: readonly Aggregate[]): Promise<void>;

  /** Büyükten küçüğe; eşitlikte anahtara göre. */
  top(query: TopQuery): Promise<TopRow[]>;

  /** Anahtara ve zamana göre sıralı; ölçüm olmayan dilim dönmez. */
  series(query: SeriesQuery): Promise<SeriesRow[]>;

  /** Bütün anahtarların dilim dilim toplamı, zamana göre sıralı; ölçüm olmayan dilim dönmez. */
  totals(query: TotalsQuery): Promise<TotalsRow[]>;

  trim(expiries: readonly Expiry[]): Promise<void>;
}
