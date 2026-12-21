import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import type { Vitals } from '../Vitals.js';
import { DEFAULT_SLOW_AFTER_MS, SLOW_OUTGOING } from './measurements.js';
import { safely } from './safely.js';

export interface OutgoingRecorderOptions {
  /** A request that takes longer than this counts as slow. */
  readonly slowAfterMs?: number;
}

/** The fields used from the request Node's `fetch` (undici) publishes; headers and body are deliberately not read. */
interface SentRequest {
  readonly method: string;
  readonly origin: string;
  readonly path: string;
}

const STARTED = 'undici:request:create';
/** The whole response has arrived. */
const FINISHED = 'undici:request:trailers';
/** The connection dropped or the caller gave up waiting (timeout). */
const FAILED = 'undici:request:error';

/**
 * Measures the requests the application sends to other systems with `fetch`; it does not touch `fetch`, it listens to
 * what Node itself publishes. The returned function stops listening; it is called when the application shuts down.
 */
export function recordOutgoing(
  vitals: Vitals,
  { slowAfterMs = DEFAULT_SLOW_AFTER_MS }: OutgoingRecorderOptions = {},
): () => void {
  // Whether the request finishes or is cut short, the entry is removed on its own.
  const startedAt = new WeakMap<object, number>();
  const start = safely('An outgoing request', (message: unknown) => {
    startedAt.set(requestOf(message), performance.now());
  });
  const finish = safely('An outgoing request', (message: unknown) => {
    const request = requestOf(message);
    const started = startedAt.get(request);
    startedAt.delete(request);

    if (started !== undefined && performance.now() - started > slowAfterMs) {
      vitals.record(SLOW_OUTGOING, `${request.method} ${addressOf(request)}`, performance.now() - started);
    }
  });

  subscribe(STARTED, start);
  subscribe(FINISHED, finish);
  subscribe(FAILED, finish);

  return () => {
    unsubscribe(STARTED, start);
    unsubscribe(FINISHED, finish);
    unsubscribe(FAILED, finish);
  };
}

function requestOf(message: unknown): SentRequest {
  return (message as { request: SentRequest }).request;
}

const NUMBER_OR_UUID = /^(?:\d+|[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i;

/**
 * Server and path. What follows the question mark is not stored; it may carry API keys and personal data. Numbers and
 * UUIDs become `:id`; otherwise every record would open a separate row.
 */
function addressOf({ origin, path }: SentRequest): string {
  const { origin: server, pathname } = new URL(path, origin);

  return (
    server +
    pathname
      .split('/')
      .map((part) => (NUMBER_OR_UUID.test(part) ? ':id' : part))
      .join('/')
  );
}
