import type { Aggregate, SeriesRow, TopOrder, TopRow, TotalsRow, VitalsStorage } from './VitalsStorage.js';

/** The application creates the table with its own migration; privileges and schema are its decision. */
export const postgresSchema = {
  up: [
    // The key may be a long query text; its hash goes into the index, not the key itself.
    `create table vitals_aggregates (
       bucket_seconds integer not null,
       bucket timestamptz not null,
       type text not null,
       key text not null,
       key_hash uuid not null generated always as (md5(key)::uuid) stored,
       count bigint not null,
       sum double precision not null,
       max double precision not null,
       last_at timestamptz not null,
       primary key (bucket_seconds, type, bucket, key_hash)
     )`,
    // Deleting does not look at the type.
    'create index vitals_aggregates_expiry_index on vitals_aggregates (bucket_seconds, bucket)',
  ],
  down: ['drop table vitals_aggregates'],
} as const;

/** It cannot be a parameter, so the ordering is picked only from here. */
const ORDER_COLUMNS: Readonly<Record<TopOrder, string>> = {
  count: 'sum(count)',
  sum: 'sum(sum)',
  max: 'max(max)',
  average: 'sum(sum) / sum(count)',
  lastAt: 'max(last_at)',
};

export interface PostgresStorageOptions {
  /**
   * Runs the query and returns the rows. The application provides the connection; the package picks no driver,
   * pool or ORM. E.g. `(sql, values) => pool.query(sql, values).then(({ rows }) => rows)`
   */
  readonly query: (sql: string, values: unknown[]) => Promise<unknown>;
}

export function postgresStorage({ query }: PostgresStorageOptions): VitalsStorage {
  return {
    async store(aggregates) {
      // Processes lock the rows in the same order; otherwise they wait on each other and one fails (deadlock).
      const rows = aggregates.toSorted(compareIdentity);

      await query(
        `insert into vitals_aggregates as existing (bucket_seconds, bucket, type, key, count, sum, max, last_at)
         select bucket_seconds, to_timestamp(bucket), type, key, count, sum, max, to_timestamp(last_at / 1000)
         from unnest($1::int[], $2::float8[], $3::text[], $4::text[], $5::bigint[], $6::float8[], $7::float8[], $8::float8[])
           as added (bucket_seconds, bucket, type, key, count, sum, max, last_at)
         on conflict (bucket_seconds, type, bucket, key_hash) do update set
           count = existing.count + excluded.count,
           sum = existing.sum + excluded.sum,
           max = greatest(existing.max, excluded.max),
           last_at = greatest(existing.last_at, excluded.last_at)`,
        [
          rows.map((row) => row.bucketSeconds),
          rows.map((row) => row.bucket),
          rows.map((row) => row.type),
          rows.map((row) => row.key),
          rows.map((row) => row.count),
          rows.map((row) => row.sum),
          rows.map((row) => row.max),
          rows.map((row) => row.lastAt),
        ],
      );
    },

    async top({ bucketSeconds, from, type, orderBy, limit }) {
      // Counts come back as numbers; they never reach 2^53.
      return (await query(
        `select key,
                sum(count)::float8 as count,
                sum(sum) as sum,
                max(max) as max,
                sum(sum) / sum(count)::float8 as average,
                (extract(epoch from max(last_at)) * 1000)::float8 as "lastAt"
         from vitals_aggregates
         where bucket_seconds = $1 and type = $2 and bucket >= to_timestamp($3)
         group by key
         order by ${ORDER_COLUMNS[orderBy]} desc, key collate "C"
         limit $4`,
        [bucketSeconds, type, from, limit],
      )) as TopRow[];
    },

    async series({ bucketSeconds, from, type, keys }) {
      return (await query(
        `select key, extract(epoch from bucket)::float8 as bucket, count::float8 as count, sum, max
         from vitals_aggregates
         where bucket_seconds = $1 and type = $2 and bucket >= to_timestamp($3)
           and key_hash in (select md5(wanted)::uuid from unnest($4::text[]) as wanted)
         order by key collate "C", bucket`,
        [bucketSeconds, type, from, keys],
      )) as SeriesRow[];
    },

    async totals({ bucketSeconds, from, type }) {
      return (await query(
        `select extract(epoch from bucket)::float8 as bucket, sum(count)::float8 as count, sum(sum) as sum,
                max(max) as max
         from vitals_aggregates
         where bucket_seconds = $1 and type = $2 and bucket >= to_timestamp($3)
         group by vitals_aggregates.bucket
         order by vitals_aggregates.bucket`,
        [bucketSeconds, type, from],
      )) as TotalsRow[];
    },

    async trim(expiries) {
      // A separate query per window: merged into one, PostgreSQL reads the whole table instead of the index.
      for (const { bucketSeconds, before } of expiries) {
        await query('delete from vitals_aggregates where bucket_seconds = $1 and bucket < to_timestamp($2)', [
          bucketSeconds,
          before,
        ]);
      }
    },
  };
}

function compareIdentity(a: Aggregate, b: Aggregate): number {
  return (
    a.bucketSeconds - b.bucketSeconds ||
    a.bucket - b.bucket ||
    compareText(a.type, b.type) ||
    compareText(a.key, b.key)
  );
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
