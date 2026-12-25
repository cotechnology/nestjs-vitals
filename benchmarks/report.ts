import { arch, cpus, platform, release, totalmem } from 'node:os';
import type { HttpOptions, HttpRow } from './http.js';
import { MODES, ROUTES } from './measured.js';
import type { StorageRow } from './storage.js';

export interface Results {
  readonly measuredAt: string;
  readonly versions: Readonly<Record<string, string>>;
  readonly options: Omit<HttpOptions, 'url'>;
  readonly http: readonly HttpRow[];
  readonly storage: readonly StorageRow[];
}

/** The tables of `docs/benchmarks.md`, straight from the measurements. */
export function report({ measuredAt, versions, options, http, storage }: Results): string {
  return [
    '## Conditions',
    '',
    `- Measured on ${measuredAt.slice(0, 10)}`,
    `- ${cpus()[0]?.model ?? 'Unknown processor'}, ${cpus().length} cores, ${Math.round(totalmem() / 2 ** 30)} GB memory, ${platform()} ${release()} ${arch()}`,
    ...Object.entries(versions).map(([name, version]) => `- ${name} ${version}`),
    `- ${options.connections} connections, each sending its next request when the previous one is answered`,
    `- ${options.rounds} rounds; in each, a new process, ${options.warmUpSeconds} s of warm-up, then ${options.seconds} s measured`,
    '',
    '## Requests',
    '',
    ...Object.entries(ROUTES).flatMap(([route, what]) => [
      `### \`GET ${route}\`: ${what.charAt(0).toLowerCase()}${what.slice(1)}`,
      '',
      ...table(
        ['', 'Requests/s', 'Lowest–highest round', 'p50 ms', 'p95 ms', 'p99 ms', 'CPU µs/request'],
        http
          .filter((row) => row.route === route)
          .map((row) => [
            MODES[row.mode],
            whole(row.requestsPerSecond),
            row.requestsPerSecondRange.map(whole).join('–'),
            row.p50.toFixed(2),
            row.p95.toFixed(2),
            row.p99.toFixed(2),
            row.cpuPerRequest.toFixed(1),
          ]),
      ),
      '',
      ...table(
        [
          '',
          'RSS MB, lowest–highest round',
          'Heap after GC MB',
          'Event loop delay p99 ms',
          'Event loop delay max ms',
        ],
        http
          .filter((row) => row.route === route)
          .map((row) => [
            MODES[row.mode],
            row.rssMbRange.map(whole).join('–'),
            row.heapMb.toFixed(1),
            row.eventLoopP99.toFixed(2),
            row.eventLoopMax.toFixed(2),
          ]),
      ),
      '',
    ]),
    '## Storage',
    '',
    ...table(
      ['Keys in every slot', 'Rows', 'Table MB', 'Indexes MB', 'Total MB'],
      storage.map((row) => [
        whole(row.keys),
        whole(row.rows),
        row.tableMb.toFixed(1),
        row.indexMb.toFixed(1),
        (row.tableMb + row.indexMb).toFixed(1),
      ]),
    ),
    '',
    ...table(
      [
        'Keys in every slot',
        'Rows per write',
        'Write p50 ms',
        'Write p95 ms',
        'WAL per write KB',
        'Dashboard 1h ms',
        'Dashboard 7d ms',
        'Delete expired ms',
      ],
      storage.map((row) => [
        whole(row.keys),
        whole(row.rowsPerWrite),
        row.writeP50.toFixed(1),
        row.writeP95.toFixed(1),
        whole(row.walKb),
        row.dashboard1h.toFixed(1),
        row.dashboard7d.toFixed(1),
        row.trim.toFixed(1),
      ]),
    ),
    '',
  ].join('\n');
}

function whole(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

function table(head: readonly string[], rows: readonly (readonly string[])[]): string[] {
  const line = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;

  return [line(head), line(head.map((_, index) => (index === 0 ? '---' : '---:'))), ...rows.map(line)];
}
