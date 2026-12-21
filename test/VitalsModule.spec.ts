import { type INestApplicationContext, Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage, Vitals, VitalsModule, type VitalsOptions, type VitalsStorage } from '../src/index.js';

const QUERY = { type: 'slow_request', window: '1h', orderBy: 'count', limit: 10 } as const;

describe('VitalsModule', () => {
  let storage: VitalsStorage;
  let app: INestApplicationContext | undefined;
  const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 17, 12) });
    storage = memoryStorage();
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  async function start(options: Partial<VitalsOptions> = {}): Promise<Vitals> {
    @Module({
      imports: [
        VitalsModule.forRootAsync({ useFactory: () => ({ storage, flushEveryMs: 5_000, ...options }) }),
      ],
    })
    class AppModule {}

    app = await NestFactory.createApplicationContext(AppModule, { logger: false });

    return app.get(Vitals);
  }

  it('stores measurements at the configured interval', async () => {
    const vitals = await start();
    vitals.record('slow_request', 'GET /recipes', 1_200);

    await vi.advanceTimersByTimeAsync(4_999);
    expect(await vitals.top(QUERY)).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(await vitals.top(QUERY)).toHaveLength(1);
  });

  it('stores what is left in memory on shutdown', async () => {
    const vitals = await start();
    vitals.record('slow_request', 'GET /recipes', 1_200);

    await app?.close();

    expect(await vitals.top(QUERY)).toHaveLength(1);
  });

  it('warns once when storing fails and keeps measuring once it recovers', async () => {
    const store = vi.spyOn(storage, 'store').mockRejectedValue(new Error('connection refused'));
    const vitals = await start();

    for (let attempt = 0; attempt < 3; attempt += 1) {
      vitals.record('slow_request', 'kesintide', 1_200);
      await vi.advanceTimersByTimeAsync(5_000);
    }

    expect(store).toHaveBeenCalledTimes(3);
    expect(warn.mock.calls).toEqual([['Measurements are not being stored: connection refused']]);

    store.mockRestore();
    vitals.record('slow_request', 'sonra', 1_200);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(log).toHaveBeenCalledWith('Measurements are being stored again');
    expect((await vitals.top(QUERY)).map(({ key }) => key)).toEqual(['sonra']);
  });

  it('does not start a second write while a slow one is running, and does not lose the new measurement', async () => {
    const writes: (() => void)[] = [];
    const original = storage.store.bind(storage);
    const store = vi.spyOn(storage, 'store').mockImplementation(async (aggregates) => {
      await new Promise<void>((resolve) => writes.push(resolve));
      await original(aggregates);
    });
    const vitals = await start();

    vitals.record('slow_request', 'GET /recipes', 1);
    await vi.advanceTimersByTimeAsync(5_000);
    vitals.record('slow_request', 'GET /recipes', 1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(store).toHaveBeenCalledTimes(1);

    writes[0]?.();
    await vi.advanceTimersByTimeAsync(5_000);
    writes[1]?.();
    await vi.advanceTimersByTimeAsync(0);

    expect(await vitals.top(QUERY)).toMatchObject([{ count: 2 }]);
  });

  it('also stores what was measured meanwhile when it shuts down during a write', async () => {
    const original = storage.store.bind(storage);
    vi.spyOn(storage, 'store').mockImplementation(async (aggregates) => {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      await original(aggregates);
    });
    const vitals = await start();

    vitals.record('slow_request', 'GET /recipes', 1);
    await vi.advanceTimersByTimeAsync(5_000);
    vitals.record('slow_request', 'GET /recipes', 1);
    const closing = app?.close();
    await vi.advanceTimersByTimeAsync(2_000);
    await closing;

    expect(await vitals.top(QUERY)).toMatchObject([{ count: 2 }]);
  });

  it('does not hold shutdown up for more than three seconds when the database does not answer', async () => {
    vi.spyOn(storage, 'store').mockReturnValue(new Promise(() => undefined));
    const vitals = await start();
    vitals.record('slow_request', 'GET /recipes', 1_200);

    const closed = vi.fn();
    const closing = app?.close().then(closed);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(closed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await closing;
    expect(closed).toHaveBeenCalled();
  });

  it('logs how many measurements were dropped when memory is full', async () => {
    const vitals = await start({ maxBufferedKeys: 1 });
    vitals.record('slow_request', 'a', 1);
    vitals.record('slow_request', 'b', 1);
    await vi.advanceTimersByTimeAsync(5_000);

    expect(warn).toHaveBeenCalledWith('1 measurements were dropped because the buffer was full');
  });

  it('sets no timer while off and stores nothing on shutdown either', async () => {
    const store = vi.spyOn(storage, 'store');
    const trim = vi.spyOn(storage, 'trim');
    const vitals = await start({ enabled: false });
    vitals.record('slow_request', 'GET /recipes', 1_200);

    await vi.advanceTimersByTimeAsync(60_000);
    await app?.close();

    expect(store).not.toHaveBeenCalled();
    expect(trim).not.toHaveBeenCalled();
  });
});
