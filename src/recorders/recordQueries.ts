import type { Vitals } from '../Vitals.js';
import { appFrame } from './appFrame.js';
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
  const { stack } = new Error();
  Error.stackTraceLimit = depth;

  return appFrame(stack)?.file ?? '';
}
