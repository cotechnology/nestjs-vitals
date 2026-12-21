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

/** The behaviour every storage implementation must follow. */
export function describeStorage(name: string, open: () => Promise<VitalsStorage>): void {
  describe(`storage: ${name}`, () => {
    let storage: VitalsStorage;

    beforeEach(async () => {
      storage = await open();
    });

    it('returns empty when nothing was measured', async () => {
      expect(await storage.top(TOP)).toEqual([]);
      expect(await storage.series({ ...TOP, keys: ['GET /recipes'] })).toEqual([]);
      expect(await storage.totals(TOP)).toEqual([]);
      await storage.store([]);
      await storage.trim([]);
      expect(await storage.top(TOP)).toEqual([]);
    });

    it('adds what is stored later to the same bucket on top of it', async () => {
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

    it('computes the average from all measurements, not from the averages of the buckets', async () => {
      await storage.store([
        aggregate({ count: 9, sum: 900, max: 100 }),
        aggregate({ bucket: NOON + 60, count: 1, sum: 1_100, max: 1_100 }),
      ]);

      expect(await storage.top(TOP)).toMatchObject([{ count: 10, average: 200 }]);
    });

    it('reads only the requested type, window and buckets', async () => {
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
    ] as const)('returns largest first when ordered by %s', async (orderBy, expected) => {
      await storage.store([
        aggregate({ key: 'sık', count: 10, sum: 2_000, max: 300, lastAt: 1_000 }),
        aggregate({ key: 'uzun', count: 2, sum: 9_000, max: 8_000, lastAt: 2_000 }),
        aggregate({ key: 'yeni', count: 1, sum: 400, max: 400, lastAt: 3_000 }),
      ]);

      expect((await storage.top({ ...TOP, orderBy })).map(({ key }) => key)).toEqual(expected);
    });

    it('orders equal values by key and does not exceed the limit', async () => {
      await storage.store(['b', 'C', 'a'].map((key) => aggregate({ key })));

      expect((await storage.top({ ...TOP, limit: 2 })).map(({ key }) => key)).toEqual(['C', 'a']);
    });

    it('stores a very long key with quotes and SQL in it as it is', async () => {
      const key = `select '"\\'; drop table vitals_aggregates; -- ${'ığüşöç €😀 '.repeat(400)}`;
      await storage.store([aggregate({ key, type: `o'tür` })]);

      expect(await storage.top({ ...TOP, type: `o'tür` })).toMatchObject([{ key }]);
    });

    it('returns only the requested keys in the series, in time order', async () => {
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

    it('merges the keys in the totals; another type, another window and old buckets are left out', async () => {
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

    it('deletes only the expired bucket; the bucket at the boundary and the other windows stay', async () => {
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
