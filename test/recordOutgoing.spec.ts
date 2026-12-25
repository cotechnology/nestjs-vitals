import { channel } from 'node:diagnostics_channel';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  memoryStorage,
  type OutgoingRecorderOptions,
  recordOutgoing,
  SLOW_OUTGOING,
  Vitals,
} from '../src/index.js';

/** The threshold is 20 ms; no real seconds are waited. */
const SLOW_AFTER_MS = 20;

describe('recordOutgoing', () => {
  let server: Server;
  let stop: () => void;

  afterEach(() => {
    vi.restoreAllMocks();
    stop();
    server.closeAllConnections();
    server.close();
  });

  /** The other system: answers an address starting with `/slow` after 40 ms and never answers `/never`. */
  async function open(options?: OutgoingRecorderOptions): Promise<{ vitals: Vitals; url: string }> {
    const vitals = new Vitals({ storage: memoryStorage(), slowAfterMs: SLOW_AFTER_MS });
    stop = recordOutgoing(vitals, options);
    server = createServer(({ url = '' }, response) => {
      if (!url.startsWith('/never')) {
        setTimeout(() => response.end('ok'), url.includes('/slow') ? 40 : 0);
      }
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));

    return { vitals, url: `http://localhost:${(server.address() as AddressInfo).port}` };
  }

  const read = async (vitals: Vitals) => {
    await vitals.flush();

    return (await vitals.top({ type: SLOW_OUTGOING, window: '1h', orderBy: 'count', limit: 10 })).map(
      ({ key, count }) => [key, count],
    );
  };

  it('records a slow request with its server and path; numbers, UUIDs and what follows the question mark are not stored', async () => {
    const { vitals, url } = await open();
    await (
      await fetch(`${url}/slow/stores/15/items?key=gizli`, { headers: { 'x-api-key': 'gizli' } })
    ).text();
    await (await fetch(`${url}/slow/stores/6f1c2a50-0b7e-4c7e-9f61-0d3a52c7b0aa/items`)).text();
    await (await fetch(`${url}/slow/stores/KADIKOY/items`, { method: 'POST', body: 'gizli' })).text();

    expect(await read(vitals)).toEqual([
      [`GET ${url}/slow/stores/:id/items`, 2],
      [`POST ${url}/slow/stores/KADIKOY/items`, 1],
    ]);
  });

  it('masks email addresses and tokens in the path without being told to', async () => {
    const { vitals, url } = await open();
    const paths = [
      ['/slow/users/ayse@example.com/orders', '/slow/users/:email/orders'],
      ['/slow/contacts/ayse%40example.com', '/slow/contacts/:email'],
      ['/slow/hooks/T0001/xoxb2408Zk3PqLm92VbN', '/slow/hooks/T0001/:token'],
      ['/slow/reset/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI3In0.c2lnbmF0dXJl', '/slow/reset/:token'],
      ['/slow/objects/507f1f77bcf86cd799439011', '/slow/objects/:token'],
      ['/slow;jsessionid=gizli/items;v=2', '/slow/items'],
      ['/slow/%E0%A4%A/x', '/slow/%E0%A4%A/x'],
      ['/slow/v2/purchase-order-documents', '/slow/v2/purchase-order-documents'],
      // Not a request to a server named `slow`.
      ['//slow', '//slow'],
    ];
    await Promise.all(paths.map(async ([sent]) => (await fetch(url + sent)).text()));

    expect(new Map((await read(vitals)) as [string, number][])).toEqual(
      new Map(paths.map(([, stored]) => [`GET ${url}${stored}`, 1])),
    );
  });

  it('masks what the application knows about; its result is masked too and cannot carry a query string', async () => {
    const asked: string[][] = [];
    const { vitals, url } = await open({
      normalizePath: (path, origin) => {
        asked.push([path, origin]);

        return `${path.replace(/^\/slow\/people\/[^/]+/, 'slow/people/:name')}?key=gizli#gizli`;
      },
    });
    await (await fetch(`${url}/slow/people/ayse/orders/15?key=gizli`)).text();

    expect(asked).toEqual([['/slow/people/ayse/orders/15', url]]);
    expect(await read(vitals)).toEqual([[`GET ${url}/slow/people/:name/orders/:id`, 1]]);
  });

  it('leaves out the requests the application does not want; an expression with a memory works every time', async () => {
    const { vitals, url } = await open({ ignore: [/\/slow\/health$/g, /^https:\/\/never\.example/] });
    await (await fetch(`${url}/slow/health`)).text();
    await (await fetch(`${url}/slow/health?again`)).text();
    await (await fetch(`${url}/slow/healthy`)).text();

    expect(await read(vitals)).toEqual([[`GET ${url}/slow/healthy`, 1]]);
  });

  it('never stores the user name and password of the address', async () => {
    const { vitals, url } = await open();
    const { port } = new URL(url);
    // `fetch` refuses such an address on its own; the channel is open to other clients too.
    const request = { method: 'GET', origin: `http://user:gizli@localhost:${port}`, path: '/slow' };
    channel('undici:request:create').publish({ request });
    await new Promise((resolve) => setTimeout(resolve, 40));
    channel('undici:request:trailers').publish({ request });

    expect(await read(vitals)).toEqual([[`GET ${url}/slow`, 1]]);
  });

  it('an error in `normalizePath` does not reach the request and nothing is stored unmasked', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { vitals, url } = await open({
      normalizePath: () => {
        throw new Error('beklenmeyen');
      },
    });

    expect(await (await fetch(`${url}/slow`)).text()).toBe('ok');
    expect(await read(vitals)).toEqual([]);
    expect(warn).toHaveBeenCalledExactlyOnceWith('An outgoing request could not be measured: beklenmeyen');
  });

  it('does not record a fast request', async () => {
    const { vitals, url } = await open();
    await (await fetch(`${url}/quick`)).text();

    expect(await read(vitals)).toEqual([]);
  });

  it('also records a request the caller gave up waiting for; does not record a connection refused right away', async () => {
    const { vitals, url } = await open();
    await expect(fetch(`${url}/never`, { signal: AbortSignal.timeout(40) })).rejects.toThrow();
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, resolve));
    const { port } = closed.address() as AddressInfo;
    await new Promise((resolve) => closed.close(resolve));
    await expect(fetch(`http://localhost:${port}/refused`)).rejects.toThrow();

    expect(await read(vitals)).toEqual([[`GET ${url}/never`, 1]]);
  });

  it('does not listen while measuring is off', async () => {
    await open();
    stop();
    stop = recordOutgoing(new Vitals({ storage: memoryStorage(), enabled: false }));

    expect(channel('undici:request:create').hasSubscribers).toBe(false);
  });

  it('records nothing after it stops listening', async () => {
    const { vitals, url } = await open();
    stop();
    await (await fetch(`${url}/slow`)).text();

    expect(await read(vitals)).toEqual([]);
  });
});
