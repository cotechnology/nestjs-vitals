# Example

A small shop that is slow on purpose, measured by nestjs-vitals. NestJS with Express, TypeORM with PostgreSQL, BullMQ with Redis.

## Run it

```sh
docker compose up --build
```

Open <http://localhost:3000/sign-in/ada>. It signs you in as Ada, who is an administrator, and takes you to the dashboard. The `traffic` service sends about eight requests in a second; the dashboard refreshes every minute, or when you reload it.

The measurements of the past 7 days are made up when the table is created, so that the charts are not empty. They are the same on every start; the newest bar is the real traffic.

`docker compose down` removes everything, the data included.

## What to look at

| Address                    | What it shows                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------------- |
| `GET /orders/:id`          | A fast request; only in the total                                                           |
| `GET /checkout/:id`        | A slow request with no other cause                                                          |
| `GET /customers/:id/total` | A slow query; the email address written into its SQL is stored as `?`                       |
| `GET /rates/:currency`     | A slow outgoing request; the email address in its path is stored as `:email`                |
| `GET /invoice`             | A long computation: event loop delay                                                        |
| `GET /broken`              | An unexpected error                                                                         |
| `POST /reports/:name`      | A job: `monthly` is slow, `unstable` succeeds when tried again, `impossible` never succeeds |

Who may see the dashboard is decided in [`src/main.ts`](src/main.ts). Open <http://localhost:3000/sign-in/grace>: Grace is not an administrator, and gets 403.

The sign-in asks for no password and is only for this example. The application listens only on your own computer.

## Without Docker for the application

With the servers of the repository's own `compose.yaml`, from the root of the repository:

```sh
docker compose up -d --wait
pnpm install && pnpm build
pnpm --filter nestjs-vitals-example build
node examples/basic/dist/main.js      # in one terminal
node examples/basic/dist/traffic.js   # in another
```
