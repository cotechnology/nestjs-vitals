# Changelog

## 0.1.0

First release.

- Recorders for slow requests (Express), slow queries (TypeORM), queue jobs (BullMQ), slow outgoing `fetch` requests, unexpected errors and event loop delay.
- PostgreSQL storage and an in-memory storage for tests; `VitalsStorage` for another database.
- A dashboard served as Express middleware, and `summarize` to read the same data in code.

Table: created by `postgresSchema.up`. Nothing to run on an existing table.
