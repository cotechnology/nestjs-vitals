import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { memoryStorage, recordOutgoing, SLOW_OUTGOING, Vitals } from '../src/index.js';

/** The threshold is 20 ms; no real seconds are waited. */
const SLOW_AFTER_MS = 20;

describe('recordOutgoing', () => {
  let server: Server;
  let stop: () => void;

  afterEach(() => {
    stop();
    server.closeAllConnections();
    server.close();
  });

  /** The other system: answers an address starting with `/slow` after 40 ms and never answers `/never`. */
  async function open(): Promise<{ vitals: Vitals; url: string }> {
    const vitals = new Vitals({ storage: memoryStorage() });
    stop = recordOutgoing(vitals, { slowAfterMs: SLOW_AFTER_MS });
    server = createServer(({ url = '' }, response) => {
      if (!url.startsWith('/never')) {
        setTimeout(() => response.end('ok'), url.startsWith('/slow') ? 40 : 0);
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

  it('records nothing after it stops listening', async () => {
    const { vitals, url } = await open();
    stop();
    await (await fetch(`${url}/slow`)).text();

    expect(await read(vitals)).toEqual([]);
  });
});
