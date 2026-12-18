import { setTimeout as wait } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EVENT_LOOP_DELAY, memoryStorage, recordEventLoop, Vitals } from '../src/index.js';

/** Gerçek saniyeler beklenmesin diye ölçüm 60 ms'de bir yazılır. */
const EVERY_MS = 60;

describe('recordEventLoop', () => {
  let stop: () => void = () => undefined;

  afterEach(() => {
    stop();
    vi.restoreAllMocks();
  });

  const read = async (vitals: Vitals) => {
    await vitals.flush();

    return vitals.top({ type: EVENT_LOOP_DELAY, window: '1h', orderBy: 'count', limit: 10 });
  };
  /** Süreci tutar: bitene kadar başka hiçbir şey çalışamaz. */
  const block = (milliseconds: number) => {
    const until = performance.now() + milliseconds;

    while (performance.now() < until) {
      // Bilerek boş.
    }
  };

  it('takılan sürecin en uzun takılmasını sürecin adıyla yazar', async () => {
    const vitals = new Vitals({ storage: memoryStorage() });
    stop = recordEventLoop(vitals, { name: 'api', everyMs: EVERY_MS });
    await wait(30);
    block(150);
    await wait(EVERY_MS + 40);
    const [row, ...others] = await read(vitals);

    expect(others).toEqual([]);
    expect(row?.key).toBe('api');
    // Sayaç 20 ms'de bir bakar; takılmanın en çok o kadarı görülmez.
    expect(row?.max).toBeGreaterThanOrEqual(130);
    expect(row?.max).toBeLessThan(1_000);
  });

  it('durdurulunca yazmayı bırakır', async () => {
    const vitals = new Vitals({ storage: memoryStorage() });
    stop = recordEventLoop(vitals, { everyMs: EVERY_MS });
    await wait(EVERY_MS + 40);
    stop();
    const [before] = await read(vitals);
    await wait(EVERY_MS + 40);
    const [after] = await read(vitals);

    expect(before?.key).toBe('app');
    expect(before?.count).toBeGreaterThanOrEqual(1);
    expect(after?.count).toBe(before?.count);
  });

  it('ölçüm kapalıysa sayaç kurmaz', () => {
    const timer = vi.spyOn(globalThis, 'setInterval');
    stop = recordEventLoop(new Vitals({ storage: memoryStorage(), enabled: false }));

    expect(timer).not.toHaveBeenCalled();
    expect(() => stop()).not.toThrow();
  });
});
