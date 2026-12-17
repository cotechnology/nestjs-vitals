import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Vitals } from '../Vitals.js';
import { DEFAULT_SLOW_AFTER_MS, SLOW_QUERY } from './measurements.js';
import { safely } from './safely.js';

export interface QueryRecorderOptions {
  readonly slowAfterMs?: number;
}

/** TypeORM'un `AfterQueryEvent`'inden kullanılan alanlar; değerler (`parameters`) bilerek okunmaz. */
interface FinishedQuery {
  readonly query: string;
  readonly executionTime?: number;
}

/** async çağrılarda ORM'un kendi satırları uygulamanınkini 10 satırlık varsayılanın dışına iter. */
const STACK_DEPTH = 50;
const OWN_FOLDER = import.meta.dirname.replace(/[\\/]recorders$/, '');

/** TypeORM dinleyicisi: `dataSource.subscribers.push(recordQueries(vitals))`. */
export function recordQueries(
  vitals: Vitals,
  { slowAfterMs = DEFAULT_SLOW_AFTER_MS }: QueryRecorderOptions = {},
): { afterQuery: (event: FinishedQuery) => void } {
  return {
    afterQuery: safely('A query', ({ query, executionTime = 0 }) => {
      // Ölçümün kendi yazması yavaşlarsa kendini ölçüp yükü artırmasın.
      if (executionTime > slowAfterMs && !query.includes('vitals_aggregates')) {
        vitals.record(SLOW_QUERY, `${callerFile()}\n${withoutLists(query)}`, executionTime);
      }
    }),
  };
}

/** `in ($1, $2, …)` kaç değerle çağrılırsa çağrılsın aynı sorgudur. */
function withoutLists(sql: string): string {
  return sql.trim().replace(/\$\d+(?:\s*,\s*\$\d+)+/g, '$…');
}

/** Sorguyu çalıştıran uygulama dosyası; satır numarası yazılmaz, çünkü her sürümde kayar. */
function callerFile(): string {
  const depth = Error.stackTraceLimit;
  Error.stackTraceLimit = STACK_DEPTH;
  const lines = new Error().stack?.split('\n').slice(1) ?? [];
  Error.stackTraceLimit = depth;

  for (const line of lines) {
    const location = /(?:\(|at (?:async )?)([^()]+):\d+:\d+\)?$/.exec(line)?.[1];

    if (location && !/node_modules|^node:/.test(location)) {
      const file = location.startsWith('file:') ? fileURLToPath(location) : location;

      if (!file.startsWith(OWN_FOLDER)) {
        return relative(process.cwd(), file);
      }
    }
  }

  return '';
}
