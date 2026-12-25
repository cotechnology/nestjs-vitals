import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import type { Vitals } from '../Vitals.js';
import { SLOW_OUTGOING } from './measurements.js';
import { safely } from './safely.js';

/** The fields used from the request Node's `fetch` (undici) publishes; headers and body are deliberately not read. */
interface SentRequest {
  readonly method: string;
  readonly origin: string;
  readonly path: string;
}

export interface OutgoingRecorderOptions {
  /**
   * Requests that are not recorded. Matched against the server and path (`https://api.example.com/orders/15`), before
   * anything is masked.
   */
  readonly ignore?: readonly RegExp[];
  /**
   * Returns the path to store, for what the package cannot recognise on its own: names, short codes. Given the path as
   * it was sent, without the query string. The built-in masking is applied to what it returns.
   */
  readonly normalizePath?: (path: string, origin: string) => string;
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
  { ignore = [], normalizePath = (path) => path }: OutgoingRecorderOptions = {},
): () => void {
  if (!vitals.enabled) {
    return () => undefined;
  }

  // Whether the request finishes or is cut short, the entry is removed on its own.
  const startedAt = new WeakMap<object, number>();
  const start = safely('An outgoing request', (message: unknown) => {
    startedAt.set(requestOf(message), performance.now());
  });
  const finish = safely('An outgoing request', (message: unknown) => {
    const request = requestOf(message);
    const started = startedAt.get(request);
    startedAt.delete(request);

    const duration = started === undefined ? 0 : performance.now() - started;

    if (duration > vitals.slowAfterMs) {
      const { origin, pathname } = addressOf(request);

      // `search` always starts from the beginning; `test` remembers its place in an expression with the `g` flag.
      if (!ignore.some((pattern) => (origin + pathname).search(pattern) >= 0)) {
        const path = maskPath(normalizePath(pathname, origin));
        vitals.record(SLOW_OUTGOING, `${request.method} ${origin}${path}`, duration);
      }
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

/** The parsed address; its `origin` carries no user name and password. */
function addressOf({ origin, path }: SentRequest): URL {
  // Joined as text: a path that starts with `//` would otherwise be read as another server. A proxy gets a full address.
  return new URL(path.startsWith('/') ? new URL(origin).origin + path : path, origin);
}

const NUMBER_OR_UUID = /^(?:\d+|[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i;
/** Keys, hashes and signed tokens are long and mix letters with digits; a word in an address does not. */
const TOKEN = /^(?=.*\d)(?=.*[a-z]).{20,}$/i;

/**
 * What follows a question mark or a hash is not stored; it may carry API keys and personal data. Parts that change with
 * every record are masked; otherwise each would open a separate row.
 */
function maskPath(path: string): string {
  const [pathname = ''] = path.split(/[?#]/);

  return pathname
    .split('/')
    .map((part) => maskSegment(part.split(';')[0] ?? ''))
    .join('/')
    .replace(/^(?!\/)/, '/');
}

function maskSegment(segment: string): string {
  const text = decoded(segment);

  if (NUMBER_OR_UUID.test(text)) {
    return ':id';
  }

  if (text.includes('@')) {
    return ':email';
  }

  return TOKEN.test(text) ? ':token' : segment;
}

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
