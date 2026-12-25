# Changelog

## 0.1.0

First public release.

- Recorders for requests (Express), slow queries (TypeORM), queue jobs (BullMQ), slow outgoing `fetch` requests, unexpected errors and event loop delay.
- PostgreSQL storage and an in-memory storage for tests; `VitalsStorage` for another database.
- A dashboard served as Express middleware, and `summarize` to read the same data in code.

Table: created by `postgresSchema.up`.

### If you used the code before this release

The table has not changed; there is nothing to run on an existing one. These have:

- **The dashboard is closed in every environment** until `authorize` is given. Before, it was open while `NODE_ENV` was not `production`. For local work pass `openInDevelopment: true` and set `NODE_ENV=development`. `authorize` must now return exactly `true`.
- **All requests are counted**, signed in or not, as a new measurement: type `REQUEST` (`request`), key `ALL_REQUESTS` (`all`). It adds one row per time slot. `requests` in the `slots` of `summarize` reads it instead of `USER_REQUEST`, so slots stored earlier show 0 there until they expire.
- **Values written into SQL are stored as `?`** and comments are removed. A query that has them starts a new row; a query with placeholders only keeps its row. The same function is exported as `normalizeSql`.
- **Email addresses and long tokens in the path of outgoing requests are masked** as `:email` and `:token`. `recordOutgoing` takes `ignore` and `normalizePath`.
- Requests that match no route are no longer counted in an application with a global prefix.
- Requests still running when the shutdown starts are now stored if the database connection is still open.
