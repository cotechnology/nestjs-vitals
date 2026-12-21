# nestjs-vitals

Shows where a NestJS application is slow. It counts slow requests, slow database queries, slow queue jobs, slow outgoing requests, unexpected errors and event loop delay. The totals are kept in your own PostgreSQL database and shown on a dashboard that comes with the package.

![The dashboard](docs/dashboard.png)

Nothing is sent to another service. Measurements are added up in memory and written to one table every 5 seconds, so a request never waits for a measurement and a failing measurement never fails a request. The table holds at most 7 days of data. Query values, query strings, request and job payloads and error messages are not stored.

The only runtime dependency is `@nestjs/common`.

## Requirements

- Node.js 22 or newer
- NestJS 12
- PostgreSQL 12 or newer for storage (an in-memory storage is included for tests)
- The request recorder and the dashboard are Express middleware
- The query recorder is for TypeORM and the job recorder for BullMQ. Both are optional; they were tried with TypeORM 1 and BullMQ 6.

The package is ES modules only. A CommonJS application can load it with `require` on Node.js 22.12 or newer.

## Install

```sh
npm install nestjs-vitals
```

## Set up

### 1. Create the table

The package does not run migrations. Add the table with your own migration tool; the statements are exported:

```ts
import { postgresSchema } from 'nestjs-vitals';

// in your migration
for (const sql of postgresSchema.up) await query(sql);
// and to undo it
for (const sql of postgresSchema.down) await query(sql);
```

The table is always named `vitals_aggregates`. The package writes the name without a schema, so the table is found through the `search_path` of your connection.

### 2. Register the module

Tell the package how to run a query. It does not pick a driver, a pool or an ORM; it uses yours.

```ts
import { Module } from '@nestjs/common';
import { postgresStorage, VitalsModule } from 'nestjs-vitals';
import { DataSource } from 'typeorm';

@Module({
  imports: [
    VitalsModule.forRootAsync({
      inject: [DataSource],
      useFactory: (dataSource: DataSource) => ({
        storage: postgresStorage({ query: (sql, values) => dataSource.query(sql, values) }),
        enabled: process.env.VITALS_ENABLED !== 'false',
      }),
    }),
  ],
})
export class AppModule {}
```

With `pg` directly: `query: (sql, values) => pool.query(sql, values).then(({ rows }) => rows)`.

With nothing to inject, `VitalsModule.forRoot({ storage })` takes the same options.

Several processes, and several copies of the same process, can write to the same table. Their measurements are added together.

Call `app.enableShutdownHooks()` so the last few seconds are written when the process stops.

### 3. Add the recorders you need

Each recorder is independent. `Vitals` is provided globally, so it can be injected anywhere.

#### Requests (Express)

Add it before any other middleware, otherwise their time is not measured.

```ts
import type { IncomingMessage } from 'node:http';
import { recordRequests, Vitals } from 'nestjs-vitals';

// What your sign-in puts on the request. With Express, extend its `Request` instead.
interface AppRequest extends IncomingMessage {
  user?: { id: string; isAdmin: boolean };
}

app.use(
  recordRequests<AppRequest>(app.get(Vitals), {
    // optional: who made the request
    userOf: (request) => request.user?.id,
  }),
);
```

Requests are grouped by route pattern (`GET /orders/:id`), never by the real address.

`userOf` is called after the request has finished, so it sees what your sign-in added. Without it the "Users" card stays empty, and so does the number of all requests on the timeline: only requests with a user are counted there.

#### Database queries (TypeORM)

```ts
import { recordQueries, Vitals } from 'nestjs-vitals';

dataSource.subscribers.push(recordQueries(vitals));
```

Queries are grouped by their text and the application file that ran them. The values are never read.

#### Queue jobs (BullMQ)

```ts
import { recordJobs, Vitals } from 'nestjs-vitals';

const jobs = recordJobs(vitals);
worker.on('completed', jobs.completed).on('failed', jobs.failed);
```

A job that will be retried is not counted as failed; a job that used up all its attempts is counted once. The error of every failing attempt, retried or not, is counted under errors.

#### Outgoing requests made with `fetch`

```ts
import { recordOutgoing, Vitals } from 'nestjs-vitals';

const stop = recordOutgoing(vitals); // call stop() on shutdown
```

`fetch` is not patched; the recorder listens to Node's own `diagnostics_channel`. Numbers and UUIDs in the path become `:id`.

#### Unexpected errors

Call it where you handle errors you did not expect, for example in your exception filter's 500 branch:

```ts
import { recordError, Vitals } from 'nestjs-vitals';

recordError(vitals, exception);
```

Only the error's name and the file and line it was thrown from are stored.

#### Event loop delay

Shows when a process was too busy to serve anyone.

```ts
import { recordEventLoop, Vitals } from 'nestjs-vitals';

const stop = recordEventLoop(vitals, { name: 'api' }); // one name per kind of process
```

Processes with the same name share one row. The longest delay of every 5 seconds is stored as one measurement; `everyMs` changes that interval.

What counts as slow is one value for every recorder: the `slowAfterMs` option of the module, 1000 ms by default. The dashboard shows the same value.

## The dashboard

Mount it on any path:

```ts
import { dashboard, Vitals } from 'nestjs-vitals';

app.use(
  '/vitals',
  dashboard<AppRequest>(app.get(Vitals), {
    authorize: (request) => request.user?.isAdmin === true,
  }),
);
```

| Option      | What it does                                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `authorize` | Decides who may open the dashboard. May return a promise. Without it the dashboard is closed when `NODE_ENV` is `production`.         |
| `users`     | Turns user ids into names: `(ids) => [{ id, name, detail? }]`. Without it the ids are shown. A user that is not returned is left out. |
| `title`     | The page title. Default `Vitals`.                                                                                                     |

The measurements cover every user of your application. In production, open the dashboard to administrators only.

`authorize` runs inside the middleware, so it sees only what earlier middleware put on the request. Nest guards do not run for it. If your sign-in lives in a guard, check the session or token yourself in `authorize`.

The page loads no external files, uses no inline scripts or styles and sends its own strict `Content-Security-Policy`. It follows the system light or dark theme and refreshes every minute while the tab is visible. Its own requests are not measured.

## Reading the measurements yourself

The dashboard is optional. The same data is available in code, for your own screen or for alerts:

```ts
import { summarize, Vitals } from 'nestjs-vitals';

const summary = await summarize(vitals, { window: '24h', order: 'count', limit: 10 });
summary.slowRequests; // [{ method, route, count, average, longest, lastAt, counts }]
```

Windows are `1h`, `6h`, `24h` and `7d`. For anything `summarize` does not cover, use `vitals.top()`, `vitals.series()` and `vitals.totals()`.

## Your own measurements

```ts
vitals.record('slow_report', 'monthly-costs', durationMs);
const slowest = await vitals.top({ type: 'slow_report', window: '24h', orderBy: 'max', limit: 10 });
```

Keep the key low in variety: a name or a pattern, not an id. Every distinct key is a row.

### Your own recorder

The built-in recorders use the same `record`. To fill a card of the dashboard from something they do not cover, for example another ORM, record with the card's type and key:

```ts
import { SLOW_QUERY, Vitals } from 'nestjs-vitals';

if (durationMs > vitals.slowAfterMs) {
  // the query text with its placeholders, never with its values
  vitals.record(SLOW_QUERY, `src/orders/OrderRepository.ts\n${sql}`, durationMs);
}
```

| Type                | Key                                                       | Value                        |
| ------------------- | --------------------------------------------------------- | ---------------------------- |
| `SLOW_REQUEST`      | `GET /orders/:id`                                         | milliseconds                 |
| `USER_REQUEST`      | the user's id, for every request                          | milliseconds                 |
| `SLOW_USER_REQUEST` | the user's id, for slow requests only                     | milliseconds                 |
| `SLOW_QUERY`        | the file, a line break, the SQL; the file may be empty    | milliseconds                 |
| `SLOW_JOB`          | the queue, a line break, the job's name                   | milliseconds                 |
| `JOB`               | the queue, for every finished job                         | milliseconds                 |
| `FAILED_JOB`        | the queue, for a job that used up its attempts            | milliseconds of last attempt |
| `SLOW_OUTGOING`     | `GET https://api.example.com/orders/:id`                  | milliseconds                 |
| `ERROR`             | the error's name, a line break, `file:line`; may be empty | none                         |
| `EVENT_LOOP_DELAY`  | the process name                                          | milliseconds                 |

## Options

| Option            | Default  | What it does                                                                                           |
| ----------------- | -------- | ------------------------------------------------------------------------------------------------------ |
| `storage`         | required | Where measurements are kept: `postgresStorage({ query })` or `memoryStorage()`.                        |
| `enabled`         | `true`   | `false` measures and writes nothing. Old measurements can still be read.                               |
| `slowAfterMs`     | `1000`   | Anything that takes longer counts as slow. Use the same value in every process that shares the table.  |
| `flushEveryMs`    | `5000`   | How often the buffer is written.                                                                       |
| `maxBufferedKeys` | `5000`   | The most distinct rows kept in memory between two writes. New keys beyond it are dropped and reported. |

## How it stores data

Single measurements are not kept. For each window the package keeps 60 slots, and for each slot and key a count, a sum, the longest value and the last time seen. A slot is 1 minute in the 1 hour window and 2 hours 48 minutes in the 7 day window. Expired slots are deleted every 10 minutes; nothing is older than 7 days.

Because a window is made of whole slots, its start is rounded: by up to 1 minute for 1 hour and up to 2 hours 48 minutes for 7 days.

If the process is killed, up to 5 seconds of measurements are lost. If the database is unreachable, measurements are dropped instead of piling up in memory.

## Another database

Implement the `VitalsStorage` interface (five methods: `store`, `top`, `series`, `totals`, `trim`) and pass it as `storage`. The shared tests in [`test/storageContract.ts`](https://github.com/cotechnology/nestjs-vitals/blob/main/test/storageContract.ts) show whether an implementation behaves like the built-in ones. The file is in the repository, not in the npm package.

## Limits to know about

- Only `fetch` is measured for outgoing requests. SMTP and database connections are not.
- TypeORM reports a query that fails or times out without its duration, so it does not appear under slow queries.
- A request that matches no route (404) and a server-sent events connection are not recorded.
- An error that crashes the process is not counted.
- The time a job waits in the queue is not measured, only the time it runs.
- The request recorder and the dashboard need Express. Fastify is not supported yet.
- An application bundled into a single file (webpack, esbuild) is not supported: the package looks for its own folder when it runs, and the dashboard serves its scripts from there.

## Upgrading

While the version is below 1.0, a minor release (0.1 to 0.2) may change the API or the table. `postgresSchema.up` always creates the current table. When a release changes the table, [CHANGELOG.md](CHANGELOG.md) gives the statements to run on an existing one.

## Development

```sh
pnpm install
docker compose up -d --wait   # PostgreSQL for the storage tests
pnpm check
```

To use another PostgreSQL server, set `VITALS_TEST_DATABASE_URL`. The tests create and drop a database named `nestjs_vitals_test` on it.

## License

MIT
