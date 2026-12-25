import { type INestApplicationContext, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Pool } from 'pg';
import { Column, DataSource, Entity, In, PrimaryGeneratedColumn } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  postgresStorage,
  recordQueries,
  SLOW_QUERY,
  summarize,
  Vitals,
  VitalsModule,
} from '../../src/index.js';
import { createTestDatabase, type TestDatabase } from '../testDatabase.js';

@Entity('customers')
class Customer {
  @PrimaryGeneratedColumn({ type: 'integer' })
  public id!: number;

  @Column({ type: 'text' })
  public email!: string;
}

const SOURCE = 'test/integration/typeorm.spec.ts';

describe('TypeORM with PostgreSQL', () => {
  let database: TestDatabase;
  let app: INestApplicationContext;
  let dataSource: DataSource;
  let vitals: Vitals;

  beforeAll(async () => {
    database = await createTestDatabase('typeorm');
  });
  afterAll(async () => {
    await database.drop();
  });

  beforeEach(async () => {
    // Below zero every query is slow, so nothing has to be waited for; one test uses a real threshold.
    await start(-1);
    await dataSource.query('truncate vitals_aggregates, customers');
    await vitals.flush();
    await dataSource.query('truncate vitals_aggregates');
  });
  afterEach(async () => {
    await app.close();
  });

  /** Set up as the README describes. */
  async function start(slowAfterMs: number): Promise<void> {
    @Module({
      imports: [
        TypeOrmModule.forRoot({
          type: 'postgres',
          url: database.url,
          entities: [Customer],
          synchronize: false,
        }),
        VitalsModule.forRootAsync({
          inject: [DataSource],
          useFactory: (source: DataSource) => ({
            storage: postgresStorage({ query: (sql, values) => source.query(sql, values) }),
            slowAfterMs,
            flushEveryMs: 60_000,
          }),
        }),
      ],
    })
    class AppModule {}

    app = await NestFactory.createApplicationContext(AppModule, { logger: false });
    dataSource = app.get(DataSource);
    vitals = app.get(Vitals);
    await dataSource.query(
      'create table if not exists customers (id serial primary key, email text not null)',
    );
    dataSource.subscribers.push(recordQueries(vitals));
  }

  const read = async () => {
    await vitals.flush();

    return (await summarize(vitals, { window: '1h', limit: 50 })).slowQueries;
  };
  /** Reads past the application, after its connection has been closed. */
  const readTable = async (sql: string) => {
    const pool = new Pool({ connectionString: database.url, max: 1 });

    try {
      return (await pool.query<{ key: string; count: number }>(sql)).rows;
    } finally {
      await pool.end();
    }
  };

  it('stores the queries of a repository with the file that ran them, never with a value', async () => {
    const customers = dataSource.getRepository(Customer);
    await customers.save({ email: 'secret@example.com' });
    await customers.findBy({ email: 'secret@example.com' });
    await customers.findBy({ id: In([1, 2]) });
    await customers.findBy({ id: In([3, 4, 5]) });
    const queries = await read();

    expect(new Set(queries.map(({ source }) => source))).toEqual(new Set([SOURCE]));
    expect(JSON.stringify(queries)).not.toContain('secret');
    expect(queries.map(({ sql, count }) => [sql.replace(/^SELECT .* FROM/, 'SELECT … FROM'), count])).toEqual(
      expect.arrayContaining([
        ['INSERT INTO "customers"("email") VALUES ($1) RETURNING "id"', 1],
        ['SELECT … FROM "customers" "Customer" WHERE (("Customer"."email" = $1))', 1],
        ['SELECT … FROM "customers" "Customer" WHERE (("Customer"."id" IN ($…)))', 2],
      ]),
    );
  });

  it('stores a hand-written query without the values and comments in it, and groups it by its text', async () => {
    for (const email of ['secret-1', 'secret-2']) {
      await dataSource.query(`select id from customers where email = '${email}' and id > 5 -- ${email}`);
    }

    expect(await read()).toMatchObject([
      { sql: 'select id from customers where email = ? and id > ?', count: 2, source: SOURCE },
    ]);
  });

  it('reads a text the way PostgreSQL itself does', async () => {
    // Each one runs on the real server, so none of them is a text PostgreSQL would read in another way.
    for (const value of [
      `'secret''s'`,
      `E'secret\\'s'`,
      `$x$secret's $$ $x$`,
      `U&'\\0073ecret'`,
      `'secret' /* it's /* a */ secret */`,
      `'secret'\n'secret'`,
      `'secret\\n'`,
    ]) {
      const [row] = await dataSource.query<{ value: string }[]>(`select ${value}::text as value, $1::text`, [
        'a',
      ]);
      expect(row?.value).toContain('secret');
    }

    const queries = await read();
    expect(JSON.stringify(queries)).not.toMatch(/secret|0073/);
    expect(queries.every(({ sql }) => sql.endsWith('as value, $1::text'))).toBe(true);
    expect(queries.reduce((sum, { count }) => sum + count, 0)).toBe(7);
  });

  it('records only the slow query when the threshold is a real one, with the time the server took', async () => {
    await app.close();
    await start(100);
    await dataSource.query('select 1');
    await dataSource.transaction((manager) => manager.query('select pg_sleep(0.15)'));
    const queries = await read();

    expect(queries).toMatchObject([{ sql: 'select pg_sleep(?)', count: 1 }]);
    expect(queries[0]?.longest).toBeGreaterThanOrEqual(150);
    expect(queries[0]?.longest).toBeLessThan(5_000);
  });

  it('does not record its own reads and writes', async () => {
    await dataSource.query('select 1');
    await read();
    await read();
    await vitals.trim();

    expect((await read()).map(({ sql, count }) => [sql, count])).toEqual([['select ?', 1]]);
  });

  it('a failing query fails with its own error and the next one is still measured', async () => {
    await expect(dataSource.query('select nothing from nowhere')).rejects.toThrow(/nowhere/);
    await dataSource.query('select 1');

    expect((await read()).map(({ sql }) => sql)).toContain('select ?');
  });

  it('stores the last measurements before the connection closes on shutdown', async () => {
    await dataSource.query('select 1');
    await app.close();

    expect(dataSource.isInitialized).toBe(false);
    expect(
      await readTable(
        `select key, count::int from vitals_aggregates where type = '${SLOW_QUERY}' and bucket_seconds = 60`,
      ),
    ).toEqual([{ key: `${SOURCE}\nselect ?`, count: 1 }]);
    await start(-1);
  });
});
