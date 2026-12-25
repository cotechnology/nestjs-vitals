import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_REQUESTS, memoryStorage, REQUEST, summarize, Vitals } from '../src/index.js';

const NOW = Date.UTC(2026, 11, 18, 10, 30, 20);

describe('summarize', () => {
  let vitals: Vitals;

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    vitals = new Vitals({ storage: memoryStorage() });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const record = (type: string, key: string, ...values: number[]) =>
    values.forEach((value) => vitals.record(type, key, value));
  const read = async (query: Partial<Parameters<typeof summarize>[1]> = {}) => {
    await vitals.flush();

    return summarize(vitals, { window: '1h', ...query });
  };

  it('returns 60 empty slots and empty lists when nothing was measured', async () => {
    const summary = await read({ window: '24h' });

    expect(summary).toMatchObject({
      measuring: true,
      slowAfterMs: 1_000,
      slotSeconds: 24 * 60,
      slowRequests: [],
      slowQueries: [],
      slowJobs: [],
      slowOutgoing: [],
      queues: [],
      errors: [],
      processes: [],
      users: [],
      slowUsers: [],
    });
    expect(summary.slots).toHaveLength(60);
    expect(new Set(summary.slots.map((slot) => JSON.stringify(slot)))).toEqual(
      new Set(['{"slowRequests":0,"longest":null,"requests":0}']),
    );
    // The last slot is the one filling up right now.
    expect(summary.from).toEqual(new Date(Date.UTC(2026, 11, 17, 10, 48)));
  });

  it('returns the threshold the recorders measured with, so the dashboard does not show another one', async () => {
    vitals = new Vitals({ storage: memoryStorage(), slowAfterMs: 250 });

    expect((await read()).slowAfterMs).toBe(250);
  });

  it('splits the slow ones into their parts; the most often slow is on top and the current measurement is in the last slot', async () => {
    record('slow_request', 'GET /orders/:id', 9_000);
    record('slow_request', 'PUT /counts/:id', 1_200, 2_000);
    record('slow_query', 'src/A.ts\nselect 1\nfrom a', 1_500);
    record('slow_query', '\nselect 2', 1_100, 1_300);
    record('slow_job', 'exports\nprepare', 7_500, 2_500);
    record('slow_outgoing', 'GET https://api.example.com/stores/:id', 1_500, 2_500);
    const summary = await read();

    expect(summary.slowRequests).toMatchObject([
      {
        method: 'PUT',
        route: '/counts/:id',
        count: 2,
        average: 1_600,
        longest: 2_000,
        lastAt: new Date(NOW),
      },
      { method: 'GET', route: '/orders/:id', count: 1, average: 9_000, longest: 9_000 },
    ]);
    expect(summary.slowQueries).toMatchObject([
      { source: null, sql: 'select 2', count: 2 },
      { source: 'src/A.ts', sql: 'select 1\nfrom a', count: 1 },
    ]);
    expect(summary.slowJobs).toMatchObject([{ queue: 'exports', name: 'prepare', count: 2, average: 5_000 }]);
    expect(summary.slowOutgoing).toMatchObject([
      { method: 'GET', url: 'https://api.example.com/stores/:id', count: 2, longest: 2_500 },
    ]);
    expect(summary.slots.at(-1)).toEqual({ slowRequests: 3, longest: 9_000, requests: 0 });
    expect(summary.slowRequests[0]?.counts).toHaveLength(60);
    expect(summary.slowRequests[0]?.counts.at(-1)).toBe(2);
    expect(summary.slowRequests[0]?.counts.at(-2)).toBe(0);
  });

  it('changes the order when the longest running is asked for; the limit applies to every list', async () => {
    record('slow_request', 'GET /a', 9_000);
    record('slow_request', 'GET /b', 1_200, 2_000);
    record('slow_request', 'GET /c', 1_100, 1_100, 1_100);

    expect((await read({ order: 'longest' })).slowRequests.map(({ route }) => route)).toEqual([
      '/a',
      '/b',
      '/c',
    ]);
    expect((await read({ limit: 2 })).slowRequests.map(({ route }) => route)).toEqual(['/c', '/b']);
  });

  it('returns queues with their finished and failed job counts, those with failed jobs on top', async () => {
    record('job', 'exports', 7_500, 2_500, 40);
    record('job', 'sync', 10);
    record('failed_job', 'mails', 30, 30);
    record('failed_job', 'sync', 30);
    const { queues } = await read();

    expect(queues.map(({ name, finished, failed }) => [name, finished, failed])).toEqual([
      ['mails', 0, 2],
      ['sync', 1, 1],
      ['exports', 3, 0],
    ]);
    expect(queues[0]?.failedCounts.at(-1)).toBe(2);
    expect(queues[2]?.finishedCounts.at(-1)).toBe(3);
  });

  it('returns errors with their name and location, and processes with their longest stall', async () => {
    record('error', 'TypeError\nsrc/A.ts:12', 0, 0, 0);
    record('error', 'QueryFailedError\n', 0);
    record('event_loop_delay', 'worker', 4, 30);
    record('event_loop_delay', 'api', 480, 20, 100);
    const { errors, processes } = await read({ order: 'longest' });

    expect(errors).toMatchObject([
      { name: 'TypeError', location: 'src/A.ts:12', count: 3, lastAt: new Date(NOW) },
      { name: 'QueryFailedError', location: null, count: 1 },
    ]);
    expect(errors[0]?.counts.at(-1)).toBe(3);
    expect(processes).toMatchObject([
      { name: 'api', longest: 480, average: 200 },
      { name: 'worker', longest: 30, average: 17 },
    ]);
    expect(processes[0]?.delays.at(-1)).toBe(480);
  });

  it('returns users with their request counts and those who experienced slowness separately', async () => {
    record('user_request', '7', 5);
    record('user_request', '9', 5, 5, 5);
    record('slow_user_request', '7', 1_500);
    const { users, slowUsers, slots } = await read();

    expect(users).toEqual([
      { id: '9', requests: 3 },
      { id: '7', requests: 1 },
    ]);
    expect(slowUsers).toEqual([{ id: '7', requests: 1 }]);
    // The total does not come from the users.
    expect(slots.at(-1)?.requests).toBe(0);
  });

  it('counts all requests into slots; the slow ones are among them, signed in or not', async () => {
    record(REQUEST, ALL_REQUESTS, 5, 5, 1_500);
    record('slow_request', 'GET /a', 1_500);
    record('user_request', '7', 5);
    const { slots } = await read();

    expect(slots.at(-1)).toEqual({ slowRequests: 1, longest: 1_500, requests: 3 });
    expect(slots.at(-2)?.requests).toBe(0);
  });

  it('says so when measuring is off', async () => {
    const closed = new Vitals({ storage: memoryStorage(), enabled: false });

    expect((await summarize(closed, { window: '7d' })).measuring).toBe(false);
  });
});
