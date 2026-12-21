import { describe, expect, it } from 'vitest';
import { memoryStorage, recordQueries, SLOW_QUERY, Vitals } from '../src/index.js';

describe('recordQueries', () => {
  async function keysOf(...events: { query: string; executionTime?: number }[]) {
    const vitals = new Vitals({ storage: memoryStorage() });
    const recorder = recordQueries(vitals);

    for (const event of events) {
      // Like the ORM: the event comes after the query has been awaited.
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

  it('records a query over one second with the file that ran it', async () => {
    expect(
      await keysOf(
        { query: 'select 1', executionTime: 1_000 },
        { query: ' select 2 ', executionTime: 1_000.5 },
        { query: 'select 3' },
      ),
    ).toEqual([{ file: 'test/recordQueries.spec.ts', sql: 'select 2', count: 1, max: 1_000.5 }]);
  });

  it('counts a query whose list differs in length as one query and leaves single values alone', async () => {
    const queries = ['$2, $3', '$2,$3, $4'].map((list) => `select * from t where a = $1 and id in (${list})`);

    expect(await keysOf(...queries.map((query) => ({ query, executionTime: 2_000 })))).toMatchObject([
      { sql: 'select * from t where a = $1 and id in ($…)', count: 2 },
    ]);
  });

  it('does not measure the query of the measuring itself', async () => {
    expect(await keysOf({ query: 'insert into vitals_aggregates …', executionTime: 9_000 })).toEqual([]);
  });
});
