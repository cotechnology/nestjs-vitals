/** `pnpm bench` measures everything; `BENCH_QUICK=1 pnpm bench` only shows that the benchmark itself works. */
import { postgresSchema } from 'nestjs-vitals';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Pool } from 'pg';
import { measureHttp } from './http.js';
import { report, type Results } from './report.js';
import { measureStorage } from './storage.js';

const SERVER_URL =
  process.env.VITALS_TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:55432/postgres';
const DATABASE = 'nestjs_vitals_bench';
const ROOT = join(import.meta.dirname, '..', '..');
const isQuick = process.env.BENCH_QUICK === '1';
const options = isQuick
  ? { rounds: 1, warmUpSeconds: 1, seconds: 1, connections: 20 }
  : { rounds: 5, warmUpSeconds: 3, seconds: 6, connections: 20 };

async function query<Row extends object>(url: string, ...statements: string[]): Promise<Row[]> {
  const pool = new Pool({ connectionString: url, max: 1 });
  let rows: Row[] = [];

  try {
    for (const statement of statements) {
      ({ rows } = await pool.query<Row>(statement));
    }
  } finally {
    await pool.end();
  }

  return rows;
}

const versionOf = (name: string) =>
  (JSON.parse(readFileSync(join(ROOT, 'node_modules', name, 'package.json'), 'utf8')) as { version: string })
    .version;
const url = new URL(SERVER_URL);
url.pathname = DATABASE;
await query(SERVER_URL, `drop database if exists ${DATABASE} with (force)`, `create database ${DATABASE}`);

try {
  await query(
    url.href,
    ...postgresSchema.up,
    'create table bench_orders (id integer primary key, customer text not null)',
    `insert into bench_orders select n, 'customer-' || n from generate_series(1, 1000) as n`,
  );
  const [server] = await query<{ version: string }>(
    url.href,
    `select current_setting('server_version') as version`,
  );
  const http = await measureHttp({ url: url.href, ...options });
  const storage = await measureStorage(url.href, isQuick ? [10, 100] : [10, 100, 1_000, 5_000]);
  const results: Results = {
    measuredAt: new Date().toISOString(),
    versions: {
      'Node.js': process.versions.node,
      NestJS: versionOf('@nestjs/core'),
      Express: createRequire(realpathSync(join(ROOT, 'node_modules/@nestjs/platform-express/package.json')))(
        'express/package.json',
      ).version as string,
      TypeORM: versionOf('typeorm'),
      PostgreSQL: server?.version ?? 'unknown',
    },
    options,
    http,
    storage,
  };

  if (!isQuick) {
    writeFileSync(join(ROOT, 'benchmarks', 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
  }

  process.stdout.write(report(results));
} finally {
  await query(SERVER_URL, `drop database if exists ${DATABASE} with (force)`);
}
