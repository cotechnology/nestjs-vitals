import type { Vitals } from '../Vitals.js';
import { appFrame } from './appFrame.js';
import { DEFAULT_SLOW_AFTER_MS, SLOW_QUERY } from './measurements.js';
import { safely } from './safely.js';

export interface QueryRecorderOptions {
  readonly slowAfterMs?: number;
}

/** The fields used from TypeORM's `AfterQueryEvent`; the values (`parameters`) are deliberately not read. */
interface FinishedQuery {
  readonly query: string;
  readonly executionTime?: number;
}

/** In async calls the ORM's own lines push the application's line beyond the default of 10 lines. */
const STACK_DEPTH = 50;

/** A TypeORM subscriber: `dataSource.subscribers.push(recordQueries(vitals))`. */
export function recordQueries(
  vitals: Vitals,
  { slowAfterMs = DEFAULT_SLOW_AFTER_MS }: QueryRecorderOptions = {},
): { afterQuery: (event: FinishedQuery) => void } {
  return {
    afterQuery: safely('A query', ({ query, executionTime = 0 }) => {
      // If the measuring's own write slows down, it should not measure itself and add to the load.
      if (executionTime > slowAfterMs && !query.includes('vitals_aggregates')) {
        vitals.record(SLOW_QUERY, `${callerFile()}\n${withoutLists(query)}`, executionTime);
      }
    }),
  };
}

/** `in ($1, $2, …)` is the same query however many values it is called with. */
function withoutLists(sql: string): string {
  return sql.trim().replace(/\$\d+(?:\s*,\s*\$\d+)+/g, '$…');
}

/** The application file that ran the query; the line number is not stored because it shifts with every release. */
function callerFile(): string {
  const depth = Error.stackTraceLimit;
  Error.stackTraceLimit = STACK_DEPTH;
  const { stack } = new Error();
  Error.stackTraceLimit = depth;

  return appFrame(stack)?.file ?? '';
}
