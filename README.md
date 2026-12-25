# nestjs-vitals

Shows where a NestJS application is slow, on a dashboard inside the application itself.

When users say "it is slow today", nestjs-vitals tells you which requests, database queries, queue jobs and calls to other systems were slow, how often and for whom, together with unexpected errors and event loop delay. It keeps totals, not traces: it answers "what should I look at first?", not "what happened in this one request?".

![The dashboard, with the data of the example application](docs/dashboard.png)

- **Self-hosted.** The measurements stay in your own PostgreSQL database. Nothing is sent anywhere, and there is no agent, collector or extra service to run.
- **Small.** The only runtime dependency is `@nestjs/common`, which you already have. It uses your database connection, and picks no driver or ORM.
- **Out of the way.** Measurements are added up in memory and written to one table every 5 seconds. A request does not wait for that write, and a failing measurement does not fail the request. In [our benchmark](docs/benchmarks.md) all recorders together took about 3 µs of processor time per request on a route that runs one query.
- **Private by default.** Values in queries, query strings, payloads and error messages are not stored. [What that covers and what it does not](#privacy).
- **Closed by default.** Nobody sees the dashboard until you say who may.

Inspired by [Laravel Pulse](https://github.com/laravel/pulse), which does this for Laravel. This is an independent package for NestJS; it is not affiliated with or endorsed by Laravel.

## Try it

The [example application](examples/basic) is slow on purpose, in every way the dashboard can show. With Docker:

```sh
git clone https://github.com/cotechnology/nestjs-vitals.git
cd nestjs-vitals/examples/basic
docker compose up --build
```

Then open <http://localhost:3000/sign-in/ada>.

## Requirements

- Node.js 22 or newer
- NestJS 12
- PostgreSQL 12 or newer for storage (an in-memory storage is included for tests)
- The request recorder and the dashboard are Express middleware
- The query recorder is for TypeORM and the job recorder for BullMQ; both are optional

The tests run on Node.js 22, 24 and 26 against real servers: NestJS 12 with Express 5, TypeORM 1, BullMQ 6, PostgreSQL 18 and Redis 8. Other versions may work but are not tested.

The package is ES modules only. A CommonJS application can load it with `require` on Node.js 22.12 or newer.

## Quick start

```sh
npm install nestjs-vitals
```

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

Every request that matched a route is counted, signed in or not, and the slow ones are among them. The total takes one row per time slot, however many routes you have.

`userOf` is called after the request has finished, so it sees what your sign-in added. Without it only the "Users" card stays empty. Return `undefined` for requests a page makes on its own (polling), and they are counted in the total but for no user.

#### Database queries (TypeORM)

```ts
import { recordQueries, Vitals } from 'nestjs-vitals';

dataSource.subscribers.push(recordQueries(vitals));
```

Queries are grouped by their text and the application file that ran them. The parameters are never read, and values written into the SQL itself are replaced: `where email = 'ada@example.com' limit 10` is stored as `where email = ? limit ?`. Comments are removed.

The file is read from the call stack. A method that returns the query's promise without awaiting it is no longer on the stack when the query ends; write `return await` there if the dashboard shows "Unknown source".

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

`fetch` is not patched; the recorder listens to Node's own `diagnostics_channel`. Only the method, the server and the path are stored. The path is masked:

| Part of the path                                                                     | Stored as |
| ------------------------------------------------------------------------------------ | --------- |
| A number or a UUID                                                                   | `:id`     |
| Anything with an `@`                                                                 | `:email`  |
| 20 or more characters with both letters and digits: keys, hashes, tokens, object ids | `:token`  |

A name (`/users/ada`), a short code or a token made of letters only looks like any other word, and is stored as it is. Tell the package about those:

```ts
recordOutgoing(vitals, {
  // not recorded at all; matched against `https://api.example.com/orders/15`
  ignore: [/^https:\/\/internal\.example\.com\//, /\/health$/],
  // returns the path to store; the masking above is applied to the result
  normalizePath: (path, origin) => path.replace(/^\/users\/[^/]+/, '/users/:name'),
});
```

The server's name is always stored. If it carries something private (`ada.example.com`), use `ignore`.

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

| Option              | What it does                                                                                                                                          |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `authorize`         | Decides who may open the dashboard. May return a promise. Only `true` opens it. Without it the dashboard is closed to everyone, in every environment. |
| `openInDevelopment` | `true` opens the dashboard to everyone while `NODE_ENV` is exactly `development`. Not looked at when `authorize` is given. Default `false`.           |
| `users`             | Turns user ids into names: `(ids) => [{ id, name, detail? }]`. Without it the ids are shown. A user that is not returned is left out.                 |
| `title`             | The page title. Default `Vitals`.                                                                                                                     |

The measurements cover every user of your application; open the dashboard to administrators only. `authorize` is asked for the page, the data, the styles and the scripts alike. If it returns anything but `true` the answer is 403, and if it throws the answer is 500; neither carries any data.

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
import { normalizeSql, SLOW_QUERY, Vitals } from 'nestjs-vitals';

if (durationMs > vitals.slowAfterMs) {
  // `normalizeSql` is what the built-in recorder uses to leave the values out
  vitals.record(SLOW_QUERY, `src/orders/OrderRepository.ts\n${normalizeSql(sql)}`, durationMs);
}
```

| Type                | Key                                                       | Value                        |
| ------------------- | --------------------------------------------------------- | ---------------------------- |
| `REQUEST`           | always `ALL_REQUESTS`, for every request                  | milliseconds                 |
| `SLOW_REQUEST`      | `GET /orders/:id`                                         | milliseconds                 |
| `USER_REQUEST`      | the user's id, for every request of a known user          | milliseconds                 |
| `SLOW_USER_REQUEST` | the user's id, for slow requests only                     | milliseconds                 |
| `SLOW_QUERY`        | the file, a line break, the SQL; the file may be empty    | milliseconds                 |
| `SLOW_JOB`          | the queue, a line break, the job's name                   | milliseconds                 |
| `JOB`               | the queue, for every finished job                         | milliseconds                 |
| `FAILED_JOB`        | the queue, for a job that used up its attempts            | milliseconds of last attempt |
| `SLOW_OUTGOING`     | `GET https://api.example.com/orders/:id`                  | milliseconds                 |
| `ERROR`             | the error's name, a line break, `file:line`; may be empty | none                         |
| `EVENT_LOOP_DELAY`  | the process name                                          | milliseconds                 |

## In production

- **Decide who sees the dashboard.** Pass `authorize`; see [the dashboard](#the-dashboard).
- **Create the table with a migration** and give it the privileges your other tables have. It holds the measurements of all users.
- **Call `app.enableShutdownHooks()`.** Measurements still in memory, and those of requests still running, are then written on shutdown. If the database does not answer, shutdown waits at most 3 seconds.
- **Use the same `slowAfterMs` in every process** that shares the table.
- **Keep a switch.** `enabled: process.env.VITALS_ENABLED !== 'false'` turns measuring off without a new release.
- **Watch the log.** The package logs one line when measurements cannot be stored, one when they can again, and one when the memory buffer was full.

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

How much space that takes depends only on how many different routes, queries, jobs and users are slow or active, not on how much traffic there is. With 100 of them active in every slot the table takes 8 MB. [The benchmarks](docs/benchmarks.md#storage) have more sizes, and the durations.

## Privacy

Not stored, by design:

- query parameters, and strings and numbers written into the SQL; SQL comments
- the real address of a request; only the pattern of its route (`/orders/:id`)
- query strings, fragments, user names and passwords of outgoing requests; headers and bodies of any request
- the data and the result of a job
- the message of an error

Stored, so make sure nothing private is in them:

- names in the SQL: tables, columns, aliases and schemas. A schema named after a customer is stored
- the ids `userOf` returns
- names of queues, jobs and errors, and paths of source files
- the server and the masked path of outgoing requests; see [the limits of the masking](#outgoing-requests-made-with-fetch)
- whatever you pass to `vitals.record` yourself

SQL is read token by token with PostgreSQL's rules, including escaped, dollar-quoted and nested forms. Where a text can be read in two ways, for example a backslash before a quote, the rest of the query is dropped and shown as `…`. Other databases have other rules: in MySQL, `"text"` is a string by default and `#` starts a comment, and both would be stored. Do not write values into the SQL there.

## Another database

Implement the `VitalsStorage` interface (five methods: `store`, `top`, `series`, `totals`, `trim`) and pass it as `storage`. The shared tests in [`test/storageContract.ts`](https://github.com/cotechnology/nestjs-vitals/blob/main/test/storageContract.ts) show whether an implementation behaves like the built-in ones. The file is in the repository, not in the npm package.

## Limits to know about

- Only `fetch` is measured for outgoing requests. SMTP and database connections are not.
- For a database other than PostgreSQL, see the note on SQL under [Privacy](#privacy).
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
docker compose up -d --wait   # disposable PostgreSQL and Redis, on ports 55432 and 56379
pnpm check                    # format, build, types, lint and all tests
pnpm test:unit                # the tests that need no server
pnpm bench                    # the benchmarks; about 10 minutes
```

To use other servers, set `VITALS_TEST_DATABASE_URL` and `VITALS_TEST_REDIS_URL`. The tests create and drop databases whose names start with `nestjs_vitals_test_`, and the benchmarks one named `nestjs_vitals_bench`; on Redis the tests use a prefix of their own.

## License

[MIT](LICENSE)

Built by [Cotech](https://github.com/cotechnology).
