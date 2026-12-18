import { beforeEach, describe, expect, it } from 'vitest';
import type { Aggregate, VitalsStorage } from '../src/index.js';

const NOON = Date.UTC(2026, 11, 17, 12) / 1_000;

function aggregate(values: Partial<Aggregate>): Aggregate {
  return {
    bucketSeconds: 60,
    bucket: NOON,
    type: 'slow_request',
    key: 'GET /recipes',
    count: 1,
    sum: 1_500,
    max: 1_500,
    lastAt: NOON * 1_000 + 250,
    ...values,
  };
}

const TOP = { bucketSeconds: 60, from: NOON, type: 'slow_request', orderBy: 'max', limit: 10 } as const;

/** Her saklama uygulamasının uyması gereken davranış. */
export function describeStorage(name: string, open: () => Promise<VitalsStorage>): void {
  describe(`saklama: ${name}`, () => {
    let storage: VitalsStorage;

    beforeEach(async () => {
      storage = await open();
    });

    it('ölçüm yokken boş döner', async () => {
      expect(await storage.top(TOP)).toEqual([]);
      expect(await storage.series({ ...TOP, keys: ['GET /recipes'] })).toEqual([]);
      expect(await storage.totals(TOP)).toEqual([]);
      await storage.store([]);
      await storage.trim([]);
      expect(await storage.top(TOP)).toEqual([]);
    });

    it('aynı dilime sonradan yazılanı üstüne ekler', async () => {
      await storage.store([aggregate({ count: 2, sum: 5_000, max: 4_000, lastAt: NOON * 1_000 + 9_000 })]);
      await storage.store([aggregate({ count: 1, sum: 1_000, max: 1_000, lastAt: NOON * 1_000 + 3_000 })]);

      expect(await storage.top(TOP)).toEqual([
        {
          key: 'GET /recipes',
          count: 3,
          sum: 6_000,
          max: 4_000,
          average: 2_000,
          lastAt: NOON * 1_000 + 9_000,
        },
      ]);
    });

    it('ortalamayı dilimlerin ortalamasından değil bütün ölçümlerden hesaplar', async () => {
      await storage.store([
        aggregate({ count: 9, sum: 900, max: 100 }),
        aggregate({ bucket: NOON + 60, count: 1, sum: 1_100, max: 1_100 }),
      ]);

      expect(await storage.top(TOP)).toMatchObject([{ count: 10, average: 200 }]);
    });

    it('yalnız istenen türü, süreyi ve dilimleri okur', async () => {
      await storage.store([
        aggregate({ key: 'ilk dilim' }),
        aggregate({ key: 'eski', bucket: NOON - 60 }),
        aggregate({ key: 'başka tür', type: 'slow_query' }),
        aggregate({ key: 'başka süre', bucketSeconds: 360 }),
      ]);

      expect((await storage.top(TOP)).map(({ key }) => key)).toEqual(['ilk dilim']);
    });

    it.each([
      ['count', ['sık', 'uzun', 'yeni']],
      ['sum', ['uzun', 'sık', 'yeni']],
      ['max', ['uzun', 'yeni', 'sık']],
      ['average', ['uzun', 'yeni', 'sık']],
      ['lastAt', ['yeni', 'uzun', 'sık']],
    ] as const)('%s sırasıyla büyükten küçüğe döner', async (orderBy, expected) => {
      await storage.store([
        aggregate({ key: 'sık', count: 10, sum: 2_000, max: 300, lastAt: 1_000 }),
        aggregate({ key: 'uzun', count: 2, sum: 9_000, max: 8_000, lastAt: 2_000 }),
        aggregate({ key: 'yeni', count: 1, sum: 400, max: 400, lastAt: 3_000 }),
      ]);

      expect((await storage.top({ ...TOP, orderBy })).map(({ key }) => key)).toEqual(expected);
    });

    it('eşit değerleri anahtara göre sıralar ve sınırı aşmaz', async () => {
      await storage.store(['b', 'C', 'a'].map((key) => aggregate({ key })));

      expect((await storage.top({ ...TOP, limit: 2 })).map(({ key }) => key)).toEqual(['C', 'a']);
    });

    it('çok uzun, tırnaklı ve SQL içeren anahtarı olduğu gibi saklar', async () => {
      const key = `select '"\\'; drop table vitals_aggregates; -- ${'ığüşöç €😀 '.repeat(400)}`;
      await storage.store([aggregate({ key, type: `o'tür` })]);

      expect(await storage.top({ ...TOP, type: `o'tür` })).toMatchObject([{ key }]);
    });

    it('seride yalnız istenen anahtarları zaman sırasıyla verir', async () => {
      await storage.store([
        aggregate({ key: 'mail', bucket: NOON + 120, count: 3, sum: 30, max: 20 }),
        aggregate({ key: 'mail', count: 1, sum: 5, max: 5 }),
        aggregate({ key: 'excel', count: 2, sum: 8, max: 6 }),
        aggregate({ key: 'istenmeyen' }),
      ]);

      expect(await storage.series({ ...TOP, keys: ['mail', 'excel', 'olmayan'] })).toEqual([
        { key: 'excel', bucket: NOON, count: 2, sum: 8, max: 6 },
        { key: 'mail', bucket: NOON, count: 1, sum: 5, max: 5 },
        { key: 'mail', bucket: NOON + 120, count: 3, sum: 30, max: 20 },
      ]);
    });

    it('toplamda anahtarları birleştirir; başka tür, süre ve eski dilim girmez', async () => {
      await storage.store([
        aggregate({ key: 'b', bucket: NOON + 60, count: 4, sum: 40, max: 12 }),
        aggregate({ key: 'a', count: 1, sum: 5, max: 5 }),
        aggregate({ key: 'b', count: 2, sum: 30, max: 20 }),
        aggregate({ key: 'a', bucket: NOON - 60 }),
        aggregate({ key: 'a', type: 'slow_query' }),
        aggregate({ key: 'a', bucketSeconds: 360 }),
      ]);

      expect(await storage.totals(TOP)).toEqual([
        { bucket: NOON, count: 3, sum: 35, max: 20 },
        { bucket: NOON + 60, count: 4, sum: 40, max: 12 },
      ]);
    });

    it('yalnız süresi dolan dilimi siler; sınırdaki dilim ve öbür süreler kalır', async () => {
      await storage.store([
        aggregate({ key: 'dolan', bucket: NOON - 60 }),
        aggregate({ key: 'sınırdaki' }),
        aggregate({ key: 'öbür süre', bucket: NOON - 360, bucketSeconds: 360 }),
      ]);
      await storage.trim([
        { bucketSeconds: 60, before: NOON },
        { bucketSeconds: 360, before: NOON - 360 },
      ]);

      expect((await storage.top({ ...TOP, from: 0 })).map(({ key }) => key)).toEqual(['sınırdaki']);
      expect((await storage.top({ ...TOP, from: 0, bucketSeconds: 360 })).map(({ key }) => key)).toEqual([
        'öbür süre',
      ]);
    });
  });
}
