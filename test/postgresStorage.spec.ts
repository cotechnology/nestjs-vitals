import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postgresStorage, Vitals } from '../src/index.js';
import { describeStorage } from './storageContract.js';
import { createTestDatabase, type TestDatabase } from './testDatabase.js';

let database: TestDatabase;
let pool: Pool;

async function openStorage() {
  await pool.query('truncate vitals_aggregates');

  return postgresStorage({ query: async (sql, values) => (await pool.query(sql, values)).rows });
}

beforeAll(async () => {
  database = await createTestDatabase('storage');
  pool = new Pool({ connectionString: database.url, max: 8 });
});

afterAll(async () => {
  await pool.end();
  await database.drop();
});

describeStorage('PostgreSQL', openStorage);

describe('several processes writing to PostgreSQL', () => {
  it('loses nothing and does not deadlock when buckets are written at the same time and in reverse order', async () => {
    const storage = await openStorage();
    const processes = Array.from({ length: 8 }, () => new Vitals({ storage }));
    const keys = Array.from({ length: 200 }, (_, index) => `GET /${index}`);

    for (let round = 0; round < 10; round += 1) {
      for (const [index, vitals] of processes.entries()) {
        for (const key of index % 2 === 0 ? keys : keys.toReversed()) {
          vitals.record('slow_request', key, 1);
        }
      }

      await Promise.all(processes.map((vitals) => vitals.flush()));
    }

    const rows = await processes[0]!.top({
      type: 'slow_request',
      window: '7d',
      orderBy: 'count',
      limit: 1_000,
    });
    expect(rows).toHaveLength(200);
    expect(new Set(rows.map(({ count }) => count))).toEqual(new Set([80]));
  });

  it('a character PostgreSQL does not accept does not keep the other measurements from being stored', async () => {
    const vitals = new Vitals({ storage: await openStorage() });
    vitals.record('slow_request', 'sıfır\0bayt', 1);
    // Both turn into the same character when stored; unless merged into one row, PostgreSQL rejects the whole write.
    vitals.record('slow_request', 'yarım \ud83d', 1);
    vitals.record('slow_request', 'yarım \ud83e', 1);
    await vitals.flush();

    const rows = await vitals.top({ type: 'slow_request', window: '1h', orderBy: 'count', limit: 10 });
    expect(rows.map(({ key, count }) => [key, count])).toEqual([
      ['yarım \ufffd', 2],
      ['sıfırbayt', 1],
    ]);
  });
});
