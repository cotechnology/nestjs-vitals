import {
  type Aggregate,
  ALL_REQUESTS,
  bucketsOf,
  ERROR,
  EVENT_LOOP_DELAY,
  FAILED_JOB,
  JOB,
  postgresSchema,
  postgresStorage,
  REQUEST,
  SLOW_JOB,
  SLOW_OUTGOING,
  SLOW_QUERY,
  SLOW_REQUEST,
  SLOW_USER_REQUEST,
  USER_REQUEST,
} from 'nestjs-vitals';
import type { DataSource } from 'typeorm';

/** Creates the tables and fills them once. A real application does this with its own migration tool. */
export async function prepareDatabase(dataSource: DataSource): Promise<void> {
  const [found] = await dataSource.query<{ exists: boolean }[]>(
    `select to_regclass('vitals_aggregates') is not null as exists`,
  );

  if (found?.exists) {
    return;
  }

  await dataSource.transaction(async (manager) => {
    await manager.query(
      'create table orders (id serial primary key, customer text not null, quantity integer not null)',
    );
    await manager.query(
      `insert into orders (customer, quantity)
       select 'customer-' || n % 100 || '@example.com', n % 7 + 1 from generate_series(1, 5000) as n`,
    );

    for (const sql of postgresSchema.up) {
      await manager.query(sql);
    }

    await postgresStorage({ query: (sql, values) => manager.query(sql, values) }).store(history(Date.now()));
  });
}

/** Type, key, how many in an hour, usual milliseconds. */
const HISTORY: readonly (readonly [type: string, key: string, hourly: number, usual: number])[] = [
  [REQUEST, ALL_REQUESTS, 1_800, 40],
  [USER_REQUEST, '1', 180, 40],
  [USER_REQUEST, '2', 620, 40],
  [USER_REQUEST, '3', 360, 40],
  [SLOW_REQUEST, 'GET /checkout/:id', 60, 380],
  [SLOW_REQUEST, 'GET /customers/:id/total', 40, 340],
  [SLOW_REQUEST, 'GET /rates/:currency', 25, 460],
  [SLOW_USER_REQUEST, '2', 70, 380],
  [SLOW_USER_REQUEST, '3', 45, 380],
  [
    SLOW_QUERY,
    `examples/basic/dist/ShopController.js\nselect sum(quantity) as total, pg_sleep(?)\n       from orders\n       where customer = ?`,
    40,
    330,
  ],
  [SLOW_OUTGOING, 'GET http://localhost:3000/partner/:email/rates/:currency', 25, 420],
  [JOB, 'reports', 110, 90],
  [FAILED_JOB, 'reports', 3, 20],
  [SLOW_JOB, 'reports\nmonthly', 25, 640],
  [ERROR, 'RangeError\nexamples/basic/dist/ReportWorker.js:29', 20, 0],
  [ERROR, 'TypeError\nexamples/basic/dist/ShopController.js:79', 8, 0],
  [EVENT_LOOP_DELAY, 'api', 720, 12],
];

/**
 * Made-up measurements of the past 7 days, so that the dashboard is not empty at the first look. The same moment
 * always gives the same numbers; there is nothing random in it.
 */
function history(now: number): Aggregate[] {
  return (['1h', '6h', '24h', '7d'] as const).flatMap((window) => {
    const buckets = bucketsOf(window, now);
    const bucketSeconds = (buckets[1] ?? 0) - (buckets[0] ?? 0);

    // The last bucket is left to the real measurements.
    return buckets.slice(0, -1).flatMap((bucket, slot) =>
      HISTORY.flatMap(([type, key, hourly, usual], row) => {
        // Busier in the middle of the window, and a little uneven.
        const load = 0.35 + 0.65 * Math.sin((Math.PI * slot) / buckets.length);
        const unevenness = 0.5 + ((slot * 7 + row * 13) % 11) / 10;
        const count = Math.round((hourly * bucketSeconds * load * unevenness) / 3_600);

        return count === 0
          ? []
          : [
              {
                bucketSeconds,
                bucket,
                type,
                key,
                count,
                sum: count * usual,
                max: usual * (1 + ((slot * 5 + row * 3) % 9) / 4),
                lastAt: (bucket + bucketSeconds / 2) * 1_000,
              },
            ];
      }),
    );
  });
}
