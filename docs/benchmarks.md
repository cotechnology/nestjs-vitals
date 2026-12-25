# Benchmarks

What nestjs-vitals costs an application, measured with [`benchmarks/`](../benchmarks). The numbers are medians of all rounds from one computer; compare the rows with each other, not with another computer.

## In short

- With the default threshold, the difference in requests per second was smaller than the difference between two rounds of the same application. In processor time, all recorders together took about 1 µs more per request on the route that does nothing, and about 3 µs more on the route that runs a query.
- The expensive part is recording something slow: the recorder then looks up which file ran the query. In the last row of each table everything counts as slow (`slowAfterMs: 0`). On the route with a query that cost about 37 µs per request and 31% of the requests per second. A threshold that most of your queries exceed is therefore a bad idea.
- What is held in memory after a garbage collection did not differ measurably.
- Storage and write time grow with the number of distinct keys, not with traffic. With 100 keys active in every slot the table takes 8 MB, and with 1,000 it takes 76 MB.
- Each process writes every 5 seconds. At 1,000 keys in every write that is 2.2 MB of write-ahead log each time, about 1.5 GB in an hour; at 100 keys it is about 140 MB. If you replicate or archive the log, keep the number of keys low or raise `flushEveryMs`.

## Conditions

- Measured on 2026-12-22
- Apple M3 Pro, 12 cores, 36 GB memory, darwin 25.6.0 arm64
- Node.js 26.7.0
- NestJS 12.7.0
- Express 5.3.0
- TypeORM 1.1.4
- PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5)
- 20 connections, each sending its next request when the previous one is answered
- 5 rounds; in each, a new process, 3 s of warm-up, then 6 s measured
- A laptop on mains power, with other programs and idle containers running. The load, the application and PostgreSQL (in Docker, with its data in memory) share it, so the processor is the limit and a disk is not measured

## Requests

### `GET /ping`: returns a small object

|                                          | Requests/s | Lowest–highest round | p50 ms | p95 ms | p99 ms | CPU µs/request |
| ---------------------------------------- | ---------: | -------------------: | -----: | -----: | -----: | -------------: |
| Without Vitals                           |     40,873 |        40,513–41,056 |   0.40 |   0.82 |   1.75 |           27.7 |
| Installed, `enabled: false`              |     41,363 |        41,007–41,511 |   0.40 |   0.81 |   1.68 |           27.5 |
| Request recorder                         |     40,704 |        40,554–41,102 |   0.41 |   0.82 |   1.73 |           28.6 |
| All recorders                            |     41,042 |        40,604–41,502 |   0.41 |   0.82 |   1.64 |           28.5 |
| All recorders, everything counts as slow |     40,901 |        39,830–41,381 |   0.42 |   0.80 |   1.64 |           28.7 |

|                                          | RSS MB, lowest–highest round | Heap after GC MB | Event loop delay p99 ms | Event loop delay max ms |
| ---------------------------------------- | ---------------------------: | ---------------: | ----------------------: | ----------------------: |
| Without Vitals                           |                      269–586 |             26.7 |                    2.13 |                    9.64 |
| Installed, `enabled: false`              |                      253–257 |             23.8 |                    2.39 |                    7.15 |
| Request recorder                         |                      257–258 |             24.0 |                    3.15 |                    7.24 |
| All recorders                            |                      255–260 |             24.1 |                    1.66 |                    7.32 |
| All recorders, everything counts as slow |                      253–256 |             24.1 |                    1.75 |                    6.09 |

### `GET /orders/42`: reads one row through TypeORM

|                                          | Requests/s | Lowest–highest round | p50 ms | p95 ms | p99 ms | CPU µs/request |
| ---------------------------------------- | ---------: | -------------------: | -----: | -----: | -----: | -------------: |
| Without Vitals                           |     17,516 |        15,868–17,866 |   1.06 |   1.85 |   2.54 |           62.2 |
| Installed, `enabled: false`              |     17,690 |        17,489–17,930 |   1.04 |   1.82 |   2.46 |           61.7 |
| Request recorder                         |     17,439 |        16,434–17,882 |   1.06 |   1.85 |   2.48 |           63.8 |
| All recorders                            |     17,017 |        14,735–17,861 |   1.08 |   1.90 |   2.66 |           65.5 |
| All recorders, everything counts as slow |     12,045 |        11,521–12,967 |   1.53 |   2.57 |   3.58 |           99.3 |

|                                          | RSS MB, lowest–highest round | Heap after GC MB | Event loop delay p99 ms | Event loop delay max ms |
| ---------------------------------------- | ---------------------------: | ---------------: | ----------------------: | ----------------------: |
| Without Vitals                           |                      278–282 |             25.3 |                    1.03 |                    7.10 |
| Installed, `enabled: false`              |                      282–288 |             25.4 |                    0.98 |                    6.83 |
| Request recorder                         |                      282–291 |             25.5 |                    1.03 |                    5.67 |
| All recorders                            |                      281–293 |             25.6 |                    1.05 |                    7.43 |
| All recorders, everything counts as slow |                      281–286 |             25.8 |                    1.03 |                    2.68 |

## Storage

The table is filled as 7 days of constant activity would fill it. A key is one route, query, job, user or address; here each is about 120 characters long and measured in every slot. A real application has far fewer keys in most slots, because only what was slow is stored by its name.

| Keys in every slot |      Rows | Table MB | Indexes MB | Total MB |
| ------------------ | --------: | -------: | ---------: | -------: |
| 10                 |     2,400 |      0.6 |        0.3 |      0.8 |
| 100                |    24,000 |      5.4 |        2.6 |      8.0 |
| 1,000              |   240,000 |     53.6 |       22.6 |     76.3 |
| 5,000              | 1,200,000 |    268.0 |      117.0 |    385.0 |

| Keys in every slot | Rows per write | Write p50 ms | Write p95 ms | WAL per write KB | Dashboard 1h ms | Dashboard 7d ms | Delete expired ms |
| ------------------ | -------------: | -----------: | -----------: | ---------------: | --------------: | --------------: | ----------------: |
| 10                 |             40 |          0.7 |          0.9 |                7 |             8.2 |             8.2 |               1.1 |
| 100                |            400 |          7.5 |         10.4 |              194 |            20.0 |            18.6 |               1.7 |
| 1,000              |          4,000 |         65.0 |         76.0 |            2,233 |            39.4 |            35.1 |               1.7 |
| 5,000              |         20,000 |        259.9 |        338.3 |           11,688 |           136.5 |            97.4 |               1.5 |

"Write" is one write of all keys; it runs in the background and no request waits for it. "Dashboard" is `summarize`, all the queries behind one load of the dashboard.

## Not measured

- Queue jobs, and requests sent with `fetch`. The outgoing recorder was listening, but these routes send nothing.
- A PostgreSQL server on another computer or with a slow disk.
- Many processes writing at the same time. The tests check that nothing is lost then, not how fast it is.

## Run it yourself

```sh
docker compose up -d --wait
pnpm install
pnpm bench                  # about 9 minutes; writes benchmarks/results.json too
BENCH_QUICK=1 pnpm bench    # half a minute, only to see that it works
```

Plug the computer in, close what you can and keep it awake; if it goes to sleep, the run stops with an error.

In every round each application runs in a new process, and the order changes from round to round. [`benchmarks/server.ts`](../benchmarks/server.ts) is the application, [`load.ts`](../benchmarks/load.ts) sends the requests and [`storage.ts`](../benchmarks/storage.ts) measures the table.
