/**
 * The examples of the README, compiled by `pnpm typecheck` so that a change to the API cannot break them unnoticed.
 * Nothing here is run. When an example has to change, the README changes with it.
 */
import type { IncomingMessage } from 'node:http';
import { Module } from '@nestjs/common';
import type { Pool } from 'pg';
import {
  dashboard,
  memoryStorage,
  normalizeSql,
  postgresSchema,
  postgresStorage,
  recordError,
  recordEventLoop,
  recordJobs,
  recordOutgoing,
  recordQueries,
  recordRequests,
  SLOW_QUERY,
  summarize,
  Vitals,
  VitalsModule,
} from '../src/index.js';

interface AppRequest extends IncomingMessage {
  user?: { id: string; isAdmin: boolean };
}

/** Only the parts of the application, the ORM and the queue that the examples touch. */
interface App {
  use(...handlers: unknown[]): void;
  get(token: typeof Vitals): Vitals;
}
interface DataSource {
  readonly subscribers: { afterQuery?(event: { query: string; executionTime?: number }): void }[];
}
interface Job {
  readonly name: string;
  readonly queueName: string;
  readonly processedOn?: number;
  readonly finishedOn?: number;
}
interface Worker {
  on(event: 'completed', listener: (job: Job) => void): this;
  on(event: 'failed', listener: (job: Job | undefined, error: Error) => void): this;
}

@Module({
  imports: [
    VitalsModule.forRootAsync({
      inject: ['POOL'],
      useFactory: (pool: Pool) => ({
        storage: postgresStorage({
          query: (sql, values) => pool.query(sql, values).then(({ rows }) => rows),
        }),
        enabled: process.env.VITALS_ENABLED !== 'false',
        slowAfterMs: 500,
      }),
    }),
  ],
})
export class AsyncExampleModule {}

@Module({ imports: [VitalsModule.forRoot({ storage: memoryStorage() })] })
export class ExampleModule {}

export async function migrate(query: (sql: string) => Promise<unknown>): Promise<void> {
  for (const sql of postgresSchema.up) await query(sql);
  for (const sql of postgresSchema.down) await query(sql);
}

export function record(app: App, dataSource: DataSource, worker: Worker, exception: unknown): (() => void)[] {
  const vitals = app.get(Vitals);

  app.use(
    recordRequests<AppRequest>(vitals, {
      userOf: (request) => request.user?.id,
    }),
  );
  dataSource.subscribers.push(recordQueries(vitals));

  const jobs = recordJobs(vitals);
  worker.on('completed', jobs.completed).on('failed', jobs.failed);

  recordError(vitals, exception);

  const stopOutgoing = recordOutgoing(vitals, {
    ignore: [/^https:\/\/internal\.example\.com\//, /\/health$/],
    normalizePath: (path, _origin) => path.replace(/^\/users\/[^/]+/, '/users/:name'),
  });

  return [stopOutgoing, recordEventLoop(vitals, { name: 'api', everyMs: 5_000 })];
}

export function show(app: App): void {
  app.use(
    '/vitals',
    dashboard<AppRequest>(app.get(Vitals), {
      authorize: (request) => request.user?.isAdmin === true,
      users: (ids) => ids.map((id) => ({ id, name: `User ${id}`, detail: 'example.com' })),
      title: 'Vitals',
    }),
  );
}

export async function read(vitals: Vitals, sql: string, durationMs: number): Promise<number> {
  const summary = await summarize(vitals, { window: '24h', order: 'count', limit: 10 });

  vitals.record('slow_report', 'monthly-costs', durationMs);
  const slowest = await vitals.top({ type: 'slow_report', window: '24h', orderBy: 'max', limit: 10 });

  if (durationMs > vitals.slowAfterMs) {
    vitals.record(SLOW_QUERY, `src/orders/OrderRepository.ts\n${normalizeSql(sql)}`, durationMs);
  }

  return summary.slowRequests.length + slowest.length;
}
