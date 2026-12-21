import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postgresSchema, postgresStorage, Vitals } from '../src/index.js';
import { describeStorage } from './storageContract.js';

const SERVER_URL =
  process.env.VITALS_TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5434/postgres';
const DATABASE = 'nestjs_vitals_test';

let pool: Pool;

async function onServer(...statements: string[]): Promise<void> {
  const server = new Pool({ connectionString: SERVER_URL, max: 1 });

  for (const statement of statements) {
    await server.query(statement);
  }

  await server.end();
}

async function openStorage() {
  await pool.query('truncate vitals_aggregates');

  return postgresStorage({ query: async (sql, values) => (await pool.query(sql, values)).rows });
}

beforeAll(async () => {
  await onServer(`drop database if exists ${DATABASE} with (force)`, `create database ${DATABASE}`);
  const url = new URL(SERVER_URL);
  url.pathname = DATABASE;
  pool = new Pool({ connectionString: url.href, max: 8 });

  for (const statement of postgresSchema.up) {
    await pool.query(statement);
  }
});

afterAll(async () => {
  for (const statement of postgresSchema.down) {
    await pool.query(statement);
  }

  await pool.end();
  await onServer(`drop database ${DATABASE}`);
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
