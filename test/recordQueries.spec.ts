import { describe, expect, it } from 'vitest';
import { memoryStorage, recordQueries, SLOW_QUERY, Vitals } from '../src/index.js';

describe('recordQueries', () => {
  async function keysOf(...events: { query: string; executionTime?: number }[]) {
    const vitals = new Vitals({ storage: memoryStorage() });
    const recorder = recordQueries(vitals);

    for (const event of events) {
      // ORM gibi: olay, sorgu beklendikten sonra gelir.
      await Promise.resolve();
      recorder.afterQuery(event);
    }

    await vitals.flush();
    const rows = await vitals.top({ type: SLOW_QUERY, window: '1h', orderBy: 'count', limit: 10 });

    return rows.map(({ key, count, max }) => ({
      file: key.split('\n')[0],
      sql: key.split('\n')[1],
      count,
      max,
    }));
  }

  it('bir saniyeyi aşan sorguyu çalıştıran dosyayla yazar', async () => {
    expect(
      await keysOf(
        { query: 'select 1', executionTime: 1_000 },
        { query: ' select 2 ', executionTime: 1_000.5 },
        { query: 'select 3' },
      ),
    ).toEqual([{ file: 'test/recordQueries.spec.ts', sql: 'select 2', count: 1, max: 1_000.5 }]);
  });

  it('listesi farklı uzunlukta olan sorguyu tek sorgu sayar, tek değerlere dokunmaz', async () => {
    const queries = ['$2, $3', '$2,$3, $4'].map((list) => `select * from t where a = $1 and id in (${list})`);

    expect(await keysOf(...queries.map((query) => ({ query, executionTime: 2_000 })))).toMatchObject([
      { sql: 'select * from t where a = $1 and id in ($…)', count: 2 },
    ]);
  });

  it('ölçümün kendi sorgusunu ölçmez', async () => {
    expect(await keysOf({ query: 'insert into vitals_aggregates …', executionTime: 9_000 })).toEqual([]);
  });
});
