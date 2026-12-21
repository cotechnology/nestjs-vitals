import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Vitals } from '../Vitals.js';
import { DEFAULT_SLOW_AFTER_MS, SLOW_REQUEST, SLOW_USER_REQUEST, USER_REQUEST } from './measurements.js';
import { safely } from './safely.js';

export interface RequestRecorderOptions<Request> {
  /** A request that takes longer than this counts as slow. */
  readonly slowAfterMs?: number;
  /**
   * The id of the user who made the request; if it returns nothing, the request is recorded for no one. Called after
   * the request has finished.
   */
  readonly userOf?: (request: Request) => string | undefined;
}

/** Express middleware. It is added before the others; otherwise their time is not measured. */
export function recordRequests<Request extends IncomingMessage>(
  vitals: Vitals,
  { slowAfterMs = DEFAULT_SLOW_AFTER_MS, userOf }: RequestRecorderOptions<Request> = {},
): (request: Request, response: ServerResponse, next: () => void) => void {
  const measure = safely('A request', (request: Request, response: ServerResponse, startedAt: number) => {
    const route = routeOf(request);

    // A request with no route (404) would open a new row every time. And a long-lived connection is opened by the
    // page, not by the user.
    if (route === undefined || isStream(request, response)) {
      return;
    }

    const duration = performance.now() - startedAt;
    const isSlow = duration > slowAfterMs;

    if (isSlow) {
      vitals.record(SLOW_REQUEST, `${request.method} ${route}`, duration);
    }

    const user = userOf?.(request);

    if (user !== undefined) {
      vitals.record(USER_REQUEST, user, duration);

      // Who experiences the slowness: whoever makes the most requests may not be the one who waits the most.
      if (isSlow) {
        vitals.record(SLOW_USER_REQUEST, user, duration);
      }
    }
  });

  return (request, response, next) => {
    const startedAt = performance.now();
    // Not `finish`: the request of a user who gave up waiting and closed the page is slow too.
    response.once('close', () => measure(request, response, startedAt));
    next();
  };
}

/**
 * The pattern of the address (`/orders/:id`), not the real one: records do not each become a row, and personal data
 * in the address is not stored.
 */
function routeOf(request: IncomingMessage): string | undefined {
  const { route } = request as { route?: { path?: unknown } };

  return typeof route?.path === 'string' ? route.path : undefined;
}

/**
 * A connection that keeps receiving events from the server (SSE) stays open on purpose. NestJS writes the response
 * type with `writeHead` and that value cannot be read with `getHeader`; so the request is checked too, as the
 * browser always opens this connection with this header.
 */
function isStream(request: IncomingMessage, response: ServerResponse): boolean {
  return [request.headers.accept, response.getHeader('content-type')].some((type) =>
    String(type).startsWith('text/event-stream'),
  );
}
