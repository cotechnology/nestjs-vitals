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
  memoryStorage,
  recordRequests,
  type RequestRecorderOptions,
  SLOW_REQUEST,
  SLOW_USER_REQUEST,
  USER_REQUEST,
  Vitals,
} from '../src/index.js';

type RoutedRequest = IncomingMessage & { route?: { path: string }; user?: string };

/** Eşik 20 ms'dir; gerçek saniye beklenmez. */
const SLOW_AFTER_MS = 20;

describe('recordRequests', () => {
  let server: Server;

  afterEach(() => {
    server.close();
    vi.restoreAllMocks();
  });

  /** Express gibi: adres kalıbı, ara katmandan sonra isteğe yazılır. */
  async function measure(
    handle: (request: RoutedRequest, response: ServerResponse) => void,
    options: RequestRecorderOptions<RoutedRequest> = {},
    giveUpAfterMs?: number,
  ): Promise<Vitals> {
    const vitals = new Vitals({ storage: memoryStorage() });
    const record = recordRequests<RoutedRequest>(vitals, { slowAfterMs: SLOW_AFTER_MS, ...options });
    const closed = Promise.withResolvers<void>();
    server = createServer((request, response) => {
      record(request, response, () => handle(request, response));
      response.once('close', () => closed.resolve());
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const call = send({ port: (server.address() as AddressInfo).port, path: '/orders/15?ad=Ayse' });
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

  it('yavaş isteği adresin kalıbıyla yazar; numara ve arama metni yazılmaz', async () => {
    const [row] = await read(await measure(answerAfter(40)), SLOW_REQUEST);

    expect(row).toMatchObject({ key: 'GET /orders/:id', count: 1 });
    expect(row?.max).toBeGreaterThan(SLOW_AFTER_MS);
  });

  it('hızlı isteği yavaş saymaz ama kişiye yazar', async () => {
    const vitals = await measure(answerAfter(0), { slowAfterMs: 5_000, userOf: () => '7' });

    expect(await read(vitals, SLOW_REQUEST)).toEqual([]);
    expect(await read(vitals, USER_REQUEST)).toMatchObject([{ key: '7', count: 1 }]);
    expect(await read(vitals, SLOW_USER_REQUEST)).toEqual([]);
  });

  it('yavaş isteği, yaşayan kişiye de yazar; kişi bilinmiyorsa yazmaz', async () => {
    const known = await measure(answerAfter(40), { userOf: () => '7' });
    expect(await read(known, SLOW_USER_REQUEST)).toMatchObject([{ key: '7', count: 1 }]);
    expect(await read(known, USER_REQUEST)).toMatchObject([{ key: '7', count: 1 }]);
    server.close();

    const unknown = await measure(answerAfter(40), { userOf: () => undefined });
    expect(await read(unknown, SLOW_REQUEST)).toHaveLength(1);
    expect(await read(unknown, SLOW_USER_REQUEST)).toEqual([]);
  });

  it('kişiyi istek bittikten sonra okur; oturum ara katmandan sonra açılır', async () => {
    const vitals = await measure(
      (request, response) => {
        request.user = '7';
        answerAfter(0)(request, response);
      },
      { userOf: ({ user }) => user },
    );

    expect(await read(vitals, USER_REQUEST)).toMatchObject([{ key: '7' }]);
  });

  it('kişinin beklemekten vazgeçtiği isteği de yazar', async () => {
    const vitals = await measure(
      (request) => {
        request.route = { path: '/reports' };
      },
      {},
      40,
    );

    expect(await read(vitals, SLOW_REQUEST)).toMatchObject([{ key: 'GET /reports' }]);
  });

  it('karşılığı olmayan adresi ve açık tutulan bağlantıyı yavaş saymaz', async () => {
    const missing = await measure((_request, response) => void setTimeout(() => response.end(), 40));
    expect(await read(missing, SLOW_REQUEST)).toEqual([]);
    server.close();

    const stream = await measure((request, response) => {
      response.setHeader('content-type', 'text/event-stream');
      answerAfter(40)(request, response);
    });
    expect(await read(stream, SLOW_REQUEST)).toEqual([]);
  });

  it('ölçerken çıkan hata isteği ve süreci düşürmez, loga yazılır', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const vitals = await measure(answerAfter(40), {
      userOf: () => {
        throw new Error('beklenmeyen');
      },
    });

    expect(warn).toHaveBeenCalledExactlyOnceWith('A request could not be measured: beklenmeyen');
    expect(await read(vitals, SLOW_REQUEST)).toHaveLength(1);
  });
});
