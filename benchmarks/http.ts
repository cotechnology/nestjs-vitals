import { type ChildProcess, fork } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { type Load, median, type Mode, MODES, type Route, ROUTES, type ServerUsage } from './measured.js';

export interface HttpOptions {
  readonly url: string;
  readonly rounds: number;
  readonly warmUpSeconds: number;
  readonly seconds: number;
  readonly connections: number;
}

export interface HttpRow {
  readonly route: Route;
  readonly mode: Mode;
  readonly requestsPerSecond: number;
  /** The slowest and the fastest round, to tell a difference from noise. */
  readonly requestsPerSecondRange: readonly [number, number];
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
  /** Microseconds of processor time per request. */
  readonly cpuPerRequest: number;
  /** A range: how much memory V8 reserves differs between two runs of the same application. */
  readonly rssMbRange: readonly [number, number];
  readonly heapMb: number;
  readonly eventLoopP99: number;
  readonly eventLoopMax: number;
}

type Round = Load & ServerUsage;

export async function measureHttp(options: HttpOptions): Promise<HttpRow[]> {
  const rounds = new Map<string, Round[]>();
  const modes = Object.keys(MODES) as Mode[];
  const routes = Object.keys(ROUTES) as Route[];

  for (let round = 0; round < options.rounds; round += 1) {
    // Another order in every round: a computer that warms up or gets busy does not always hit the same one.
    const order = modes.map((_, index) => modes[(index + round) % modes.length] ?? 'baseline');

    for (const mode of order) {
      for (const route of routes) {
        const id = `${route} ${mode}`;
        rounds.set(id, [...(rounds.get(id) ?? []), await measure(mode, route, options)]);
        process.stderr.write(`round ${round + 1}/${options.rounds}: ${id}\n`);
      }
    }
  }

  return routes.flatMap((route) =>
    modes.map((mode): HttpRow => {
      const all = rounds.get(`${route} ${mode}`) ?? [];
      const of = (value: (round: Round) => number) => median(all.map(value));
      const rates = all.map(({ requests, seconds }) => requests / seconds);
      const memory = all.map(({ rssMb }) => rssMb);

      return {
        route,
        mode,
        requestsPerSecond: median(rates),
        requestsPerSecondRange: [Math.min(...rates), Math.max(...rates)],
        p50: of(({ p50 }) => p50),
        p95: of(({ p95 }) => p95),
        p99: of(({ p99 }) => p99),
        cpuPerRequest: of(({ cpuMs, requests }) => (cpuMs * 1_000) / requests),
        rssMbRange: [Math.min(...memory), Math.max(...memory)],
        heapMb: of(({ heapMb }) => heapMb),
        eventLoopP99: of(({ eventLoopP99 }) => eventLoopP99),
        eventLoopMax: of(({ eventLoopMax }) => eventLoopMax),
      };
    }),
  );
}

async function measure(mode: Mode, route: Route, options: HttpOptions): Promise<Round> {
  const server = fork(join(import.meta.dirname, 'server.js'), [mode], {
    execArgv: ['--expose-gc'],
    env: { ...process.env, BENCH_DATABASE_URL: options.url, NODE_ENV: 'production' },
  });

  try {
    const { port } = await answer<{ port: number }>(server);
    const url = `http://127.0.0.1:${port}${route}`;
    await load(url, options.connections, options.warmUpSeconds);
    server.send('start');
    await answer(server);
    const sent = await load(url, options.connections, options.seconds);
    server.send('stop');
    const usage = await answer<ServerUsage>(server);
    const closed = once(server, 'exit');
    server.send('close');
    await closed;

    return { ...sent, ...usage };
  } finally {
    server.kill();
  }
}

async function load(url: string, connections: number, seconds: number): Promise<Load> {
  return answer<Load>(
    fork(join(import.meta.dirname, 'load.js'), [url, String(connections), String(seconds)]),
  );
}

/** The next message of the process; an error if it exits without one. */
function answer<Message>(child: ChildProcess): Promise<Message> {
  return new Promise((resolve, reject) => {
    const exited = (code: number | null) => reject(new Error(`A process exited with ${code}`));
    child.once('exit', exited);
    child.once('message', (message) => {
      child.off('exit', exited);
      resolve(message as Message);
    });
  });
}
