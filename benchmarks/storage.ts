import {
  type Aggregate,
  bucketsOf,
  postgresStorage,
  summarize,
  Vitals,
  type VitalsWindow,
} from 'nestjs-vitals';
import { Pool } from 'pg';
import { median, quantile } from './measured.js';

export interface StorageRow {
  /** Distinct keys measured in every slot of every window. */
  readonly keys: number;
  readonly rows: number;
  readonly tableMb: number;
  readonly indexMb: number;
  /** One write of all keys, as every process does every 5 seconds. Milliseconds. */
  readonly writeP50: number;
  readonly writeP95: number;
  readonly rowsPerWrite: number;
  /** Write-ahead log one write leaves behind. */
  readonly walKb: number;
  readonly dashboard1h: number;
  readonly dashboard7d: number;
  readonly trim: number;
}

const WINDOWS: readonly VitalsWindow[] = ['1h', '6h', '24h', '7d'];
const TYPES = ['slow_request', 'slow_query', 'user_request', 'slow_outgoing'] as const;
const ROWS_PER_INSERT = 20_000;
const REPEATS = 20;

/** Fills the table as 7 days of constant traffic would, then writes to it and reads from it. */
export async function measureStorage(url: string, cardinalities: readonly number[]): Promise<StorageRow[]> {
  const pool = new Pool({ connectionString: url, max: 4 });
  const storage = postgresStorage({ query: async (sql, values) => (await pool.query(sql, values)).rows });
  const found: StorageRow[] = [];

  try {
    for (const keys of cardinalities) {
      process.stderr.write(`storage: ${keys} keys\n`);
      await pool.query('truncate vitals_aggregates');
      const filled = fill(keys);

      for (let from = 0; from < filled.length; from += ROWS_PER_INSERT) {
        await storage.store(filled.slice(from, from + ROWS_PER_INSERT));
      }

      await pool.query('vacuum (analyze) vitals_aggregates');
      const [size] = (
        await pool.query<{ rows: number; table: number; index: number }>(
          `select (select count(*) from vitals_aggregates)::float8 as rows,
                  pg_table_size('vitals_aggregates')::float8 / 2 ^ 20 as table,
                  pg_indexes_size('vitals_aggregates')::float8 / 2 ^ 20 as index`,
        )
      ).rows;
      const vitals = new Vitals({ storage, maxBufferedKeys: keys });
      const recordAll = () => {
        for (let key = 0; key < keys; key += 1) {
          vitals.record(typeOf(key), keyOf(key), 1_000 + key);
        }
      };
      // The first write of a slot adds rows, the others update them; almost all writes are of the second kind.
      recordAll();
      await vitals.flush();
      const before = await walPosition(pool);
      const writes = await repeat(REPEATS, () => vitals.flush(), recordAll);
      const wal = (await walPosition(pool)) - before;
      const read = async (window: VitalsWindow) =>
        median(await repeat(REPEATS, () => summarize(vitals, { window })));

      found.push({
        keys,
        rows: size?.rows ?? 0,
        tableMb: size?.table ?? 0,
        indexMb: size?.index ?? 0,
        writeP50: median(writes),
        writeP95: quantile(
          writes.toSorted((a, b) => a - b),
          0.95,
        ),
        rowsPerWrite: keys * WINDOWS.length,
        walKb: wal / REPEATS / 1_024,
        dashboard1h: await read('1h'),
        dashboard7d: await read('7d'),
        trim: median(await repeat(REPEATS, () => vitals.trim())),
      });
    }

    await pool.query('truncate vitals_aggregates');
  } finally {
    await pool.end();
  }

  return found;
}

async function repeat(
  times: number,
  run: () => Promise<unknown>,
  before: () => void = () => undefined,
): Promise<number[]> {
  const durations: number[] = [];

  for (let time = 0; time < times; time += 1) {
    before();
    const started = performance.now();
    await run();
    durations.push(performance.now() - started);
  }

  return durations;
}

async function walPosition(pool: Pool): Promise<number> {
  const { rows } = await pool.query<{ position: number }>(
    `select pg_wal_lsn_diff(pg_current_wal_insert_lsn(), '0/0')::float8 as position`,
  );

  return rows[0]?.position ?? 0;
}

function typeOf(key: number): string {
  return TYPES[key % TYPES.length] ?? TYPES[0];
}

/** About 120 characters: longer than a route, shorter than most queries. */
function keyOf(key: number): string {
  return `src/orders/OrderRepository.ts\nselect id, customer, total from orders where status = $1 and region_${key} = $2 order by id`;
}

function fill(keys: number): Aggregate[] {
  const now = Date.now();

  return WINDOWS.flatMap((window) => {
    const buckets = bucketsOf(window, now);
    const bucketSeconds = (buckets[1] ?? 0) - (buckets[0] ?? 0);

    return buckets.flatMap((bucket) =>
      Array.from({ length: keys }, (_, key) => ({
        bucketSeconds,
        bucket,
        type: typeOf(key),
        key: keyOf(key),
        count: 1 + (key % 7),
        sum: 1_500 * (1 + (key % 7)),
        max: 1_500 + key,
        lastAt: bucket * 1_000,
      })),
    );
  });
}
