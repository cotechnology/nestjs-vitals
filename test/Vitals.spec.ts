import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bucketsOf, memoryStorage, Vitals, type VitalsStorage } from '../src/index.js';

const QUERY = { type: 'slow_request', orderBy: 'count', limit: 10 } as const;

describe('Vitals', () => {
  let storage: VitalsStorage;
  let vitals: Vitals;

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 17, 12, 0, 30) });
    storage = memoryStorage();
    vitals = new Vitals({ storage });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('collects measurements; they cannot be read until stored', async () => {
    vitals.record('slow_request', 'GET /recipes', 1_200);
    vitals.record('slow_request', 'GET /recipes', 4_000);
    expect(await vitals.top({ ...QUERY, window: '1h' })).toEqual([]);

    await vitals.flush();

    expect(await vitals.top({ ...QUERY, window: '1h' })).toEqual([
      { key: 'GET /recipes', count: 2, sum: 5_200, max: 4_000, average: 2_600, lastAt: Date.now() },
    ]);
  });

  it('does not store a stored measurement a second time', async () => {
    vitals.record('exception', 'TypeError');
    await vitals.flush();
    await vitals.flush();

    expect(await vitals.top({ ...QUERY, type: 'exception', window: '1h' })).toMatchObject([
      { count: 1, sum: 0 },
    ]);
  });

  it.each([
    ['1h', 59, 61],
    ['6h', 5 * 60 + 53, 6 * 60 + 1],
    ['24h', 23 * 60 + 35, 24 * 60 + 1],
    ['7d', 7 * 24 * 60 - 169, 7 * 24 * 60 + 1],
  ] as const)(
    'shows only the measurement within that window when %s is picked',
    async (window, insideMinutes, outsideMinutes) => {
      vitals.record('slow_request', 'GET /recipes', 1_200);
      await vitals.flush();
      const recordedAt = Date.now();

      vi.setSystemTime(recordedAt + insideMinutes * 60_000);
      expect(await vitals.top({ ...QUERY, window })).toHaveLength(1);

      vi.setSystemTime(recordedAt + outsideMinutes * 60_000);
      expect(await vitals.top({ ...QUERY, window })).toEqual([]);
    },
  );

  it('keeps two buckets apart when the minute changes between writes, and merges them in a long window', async () => {
    vitals.record('queue_done', 'mail', 10);
    vi.advanceTimersByTime(60_000);
    vitals.record('queue_done', 'mail', 20);
    await vitals.flush();

    const series = { type: 'queue_done', keys: ['mail'] };
    expect((await vitals.series({ ...series, window: '1h' })).map(({ sum }) => sum)).toEqual([10, 20]);
    expect((await vitals.series({ ...series, window: '7d' })).map(({ sum }) => sum)).toEqual([30]);
  });

  it('returns the 60 buckets of the window oldest first; the current measurement is in the last one', async () => {
    vitals.record('slow_request', 'GET /recipes', 1_200);
    await vitals.flush();
    const buckets = bucketsOf('24h', Date.now());

    expect(buckets).toHaveLength(60);
    expect(buckets[1]! - buckets[0]!).toBe(24 * 60);
    expect(await vitals.totals({ type: 'slow_request', window: '24h' })).toEqual([
      { bucket: buckets.at(-1), count: 1, sum: 1_200, max: 1_200 },
    ]);
  });

  it('deletes what has expired and keeps the window that can still be picked', async () => {
    vitals.record('slow_request', 'GET /recipes', 1_200);
    await vitals.flush();
    const recordedAt = Date.now();

    vi.setSystemTime(recordedAt + 2 * 60 * 60_000);
    await vitals.trim();
    expect(await vitals.top({ ...QUERY, window: '24h' })).toHaveLength(1);

    // That it was deleted shows in it not appearing even when the clock is turned back.
    vi.setSystemTime(recordedAt);
    expect(await vitals.top({ ...QUERY, window: '1h' })).toEqual([]);

    vi.setSystemTime(recordedAt + 8 * 24 * 60 * 60_000);
    await vitals.trim();
    vi.setSystemTime(recordedAt);
    expect(await vitals.top({ ...QUERY, window: '7d' })).toEqual([]);
  });

  it('counts and drops a new key when memory is full, and keeps collecting the known one', async () => {
    vitals = new Vitals({ storage, maxBufferedKeys: 2 });

    for (const key of ['a', 'b', 'c', 'd', 'a']) {
      vitals.record('slow_request', key, 1);
    }

    expect(await vitals.flush()).toBe(2);
    expect((await vitals.top({ ...QUERY, window: '1h' })).map(({ key, count }) => [key, count])).toEqual([
      ['a', 2],
      ['b', 1],
    ]);

    vitals.record('slow_request', 'c', 1);
    expect(await vitals.flush()).toBe(0);
  });

  it('does not count a duration that is not a number or is infinite', async () => {
    vitals.record('slow_request', 'GET /recipes', Number.NaN);
    vitals.record('slow_request', 'GET /recipes', Number.POSITIVE_INFINITY);
    await vitals.flush();

    expect(await vitals.top({ ...QUERY, window: '1h' })).toEqual([]);
  });

  it('cuts a very long key short', async () => {
    vitals.record('slow_query', 'x'.repeat(4_001), 1);
    await vitals.flush();

    const [row] = await vitals.top({ ...QUERY, type: 'slow_query', window: '1h' });
    expect(row?.key).toHaveLength(4_000);
  });

  it('does not measure while off but reads earlier measurements', async () => {
    vitals.record('slow_request', 'GET /recipes', 1_200);
    await vitals.flush();

    const disabled = new Vitals({ storage, enabled: false });
    disabled.record('slow_request', 'GET /orders', 1_200);
    await disabled.flush();

    expect((await disabled.top({ ...QUERY, window: '1h' })).map(({ key }) => key)).toEqual(['GET /recipes']);
  });
});
