import {
  createServer,
  type IncomingMessage,
  request as send,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_REQUESTS,
  memoryStorage,
  recordRequests,
  REQUEST,
  type RequestRecorderOptions,
  SLOW_REQUEST,
  SLOW_USER_REQUEST,
  USER_REQUEST,
  Vitals,
} from '../src/index.js';

type RoutedRequest = IncomingMessage & { route?: { path: string }; user?: string };

/** The threshold is 20 ms; no real seconds are waited. */
const SLOW_AFTER_MS = 20;

describe('recordRequests', () => {
  let server: Server | undefined;

  afterEach(() => {
    server?.close();
    vi.restoreAllMocks();
  });

  /** Like Express: the address pattern is written to the request after the middleware. */
  async function measure(
    handle: (request: RoutedRequest, response: ServerResponse) => void,
    options: RequestRecorderOptions<RoutedRequest> = {},
    giveUpAfterMs?: number,
    slowAfterMs = SLOW_AFTER_MS,
  ): Promise<Vitals> {
    const vitals = new Vitals({ storage: memoryStorage(), slowAfterMs });
    const record = recordRequests<RoutedRequest>(vitals, options);
    const closed = Promise.withResolvers<void>();
    const listening = createServer((request, response) => {
      record(request, response, () => handle(request, response));
      response.once('close', () => closed.resolve());
    });
    server = listening;
    await new Promise<void>((resolve) => listening.listen(0, resolve));
    const call = send({ port: (listening.address() as AddressInfo).port, path: '/orders/15?ad=Ayse' });
    call.on('response', (response) => response.resume());
    call.on('error', () => undefined);
    call.end();

    if (giveUpAfterMs !== undefined) {
      setTimeout(() => call.destroy(), giveUpAfterMs);
    }

    await closed.promise;
    await vitals.flush();

    return vitals;
  }

  const read = (vitals: Vitals, type: string) =>
    vitals.top({ type, window: '1h', orderBy: 'count', limit: 10 });

  const answerAfter = (milliseconds: number) => (request: RoutedRequest, response: ServerResponse) => {
    request.route = { path: '/orders/:id' };
    setTimeout(() => response.end(), milliseconds);
  };

  it('records a slow request with the pattern of its address; the number and the search text are not stored', async () => {
    const [row] = await read(await measure(answerAfter(40)), SLOW_REQUEST);

    expect(row).toMatchObject({ key: 'GET /orders/:id', count: 1 });
    expect(row?.max).toBeGreaterThan(SLOW_AFTER_MS);
  });

  it('does not count a fast request as slow but records it for the user', async () => {
    const vitals = await measure(answerAfter(0), { userOf: () => '7' }, undefined, 5_000);

    expect(await read(vitals, SLOW_REQUEST)).toEqual([]);
    expect(await read(vitals, USER_REQUEST)).toMatchObject([{ key: '7', count: 1 }]);
    expect(await read(vitals, SLOW_USER_REQUEST)).toEqual([]);
  });

  it('also records a slow request for the user who experienced it; not when the user is unknown', async () => {
    const known = await measure(answerAfter(40), { userOf: () => '7' });
    expect(await read(known, SLOW_USER_REQUEST)).toMatchObject([{ key: '7', count: 1 }]);
    expect(await read(known, USER_REQUEST)).toMatchObject([{ key: '7', count: 1 }]);
    server?.close();

    const unknown = await measure(answerAfter(40), { userOf: () => undefined });
    expect(await read(unknown, SLOW_REQUEST)).toHaveLength(1);
    expect(await read(unknown, SLOW_USER_REQUEST)).toEqual([]);
  });

  it('counts every request in one row, whether or not it was slow and its user is known', async () => {
    const fast = await measure(answerAfter(0), {}, undefined, 5_000);
    expect(await read(fast, REQUEST)).toMatchObject([{ key: ALL_REQUESTS, count: 1 }]);
    expect(await read(fast, USER_REQUEST)).toEqual([]);
    server?.close();

    const slow = await measure(answerAfter(40), { userOf: () => '7' });
    const [all] = await read(slow, REQUEST);
    const [slowOne] = await read(slow, SLOW_REQUEST);
    expect(all).toMatchObject({ key: ALL_REQUESTS, count: 1, max: slowOne?.max });
  });

  it('passes the request on and does not touch its response while measuring is off', () => {
    const vitals = new Vitals({ storage: memoryStorage(), enabled: false });
    const [next, once] = [vi.fn(), vi.fn()];
    recordRequests(vitals)({} as IncomingMessage, { once } as unknown as ServerResponse, next);

    expect(next).toHaveBeenCalledExactlyOnceWith();
    expect(once).not.toHaveBeenCalled();
  });

  it('reads the user after the request has finished; the session is opened after the middleware', async () => {
    const vitals = await measure(
      (request, response) => {
        request.user = '7';
        answerAfter(0)(request, response);
      },
      { userOf: ({ user }) => user },
    );

    expect(await read(vitals, USER_REQUEST)).toMatchObject([{ key: '7' }]);
  });

  it('also records a request the user gave up waiting for', async () => {
    const vitals = await measure(
      (request) => {
        request.route = { path: '/reports' };
      },
      {},
      40,
    );

    expect(await read(vitals, SLOW_REQUEST)).toMatchObject([{ key: 'GET /reports' }]);
  });

  it('does not count an address that matches nothing or a connection kept open as slow', async () => {
    const missing = await measure((_request, response) => void setTimeout(() => response.end(), 40));
    expect(await read(missing, SLOW_REQUEST)).toEqual([]);
    expect(await read(missing, REQUEST)).toEqual([]);
    server?.close();

    const stream = await measure((request, response) => {
      response.setHeader('content-type', 'text/event-stream');
      answerAfter(40)(request, response);
    });
    expect(await read(stream, SLOW_REQUEST)).toEqual([]);
    expect(await read(stream, REQUEST)).toEqual([]);
  });

  it('an error raised while measuring does not bring down the request or the process; it is logged', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const vitals = await measure(answerAfter(40), {
      userOf: () => {
        throw new Error('beklenmeyen');
      },
    });

    expect(warn).toHaveBeenCalledExactlyOnceWith('A request could not be measured: beklenmeyen');
    expect(await read(vitals, SLOW_REQUEST)).toHaveLength(1);
    expect(await read(vitals, REQUEST)).toHaveLength(1);
  });
});
