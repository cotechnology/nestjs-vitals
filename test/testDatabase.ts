import { Pool } from 'pg';
import { postgresSchema } from '../src/index.js';

const SERVER_URL =
  process.env.VITALS_TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:55432/postgres';

export interface TestDatabase {
  readonly url: string;
  readonly drop: () => Promise<void>;
}

/** A database of its own for one test file, with the package's table in it; test files run at the same time. */
export async function createTestDatabase(name: string): Promise<TestDatabase> {
  const database = `nestjs_vitals_test_${name}`;
  await run(SERVER_URL, `drop database if exists ${database} with (force)`, `create database ${database}`);
  const url = new URL(SERVER_URL);
  url.pathname = database;
  await run(url.href, ...postgresSchema.up);

  return {
    url: url.href,
    drop: async () => {
      await run(url.href, ...postgresSchema.down);
      await run(SERVER_URL, `drop database ${database} with (force)`);
    },
  };
}

async function run(url: string, ...statements: string[]): Promise<void> {
  const pool = new Pool({ connectionString: url, max: 1 });

  try {
    for (const statement of statements) {
      await pool.query(statement);
    }
  } finally {
    await pool.end();
  }
}
