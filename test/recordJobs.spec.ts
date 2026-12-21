import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ERROR, FAILED_JOB, JOB, memoryStorage, recordJobs, SLOW_JOB, Vitals } from '../src/index.js';

const STARTED = Date.UTC(2026, 11, 17, 10);

describe('recordJobs', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function open(): { vitals: Vitals; jobs: ReturnType<typeof recordJobs> } {
    vi.useFakeTimers({ now: STARTED + 5_000 });
    const vitals = new Vitals({ storage: memoryStorage() });

    return { vitals, jobs: recordJobs(vitals) };
  }

  const read = async (vitals: Vitals, type: string) => {
    await vitals.flush();

    return (await vitals.top({ type, window: '1h', orderBy: 'count', limit: 10 })).map(
      ({ key, count, max }) => [key, count, max],
    );
  };
  const job = (ranForMs: number | null, name = 'prepare') => ({
    name,
    queueName: 'exports',
    processedOn: STARTED,
    ...(ranForMs !== null && { finishedOn: STARTED + ranForMs }),
    data: { secret: 'yazılmaz' },
  });

  it('counts a finished job for its queue; records as slow only the one over 1 second', async () => {
    const { vitals, jobs } = open();
    jobs.completed(job(1_000));
    jobs.completed(job(1_001));
    jobs.completed(job(4_000, 'cleanup'));

    expect(await read(vitals, JOB)).toEqual([['exports', 3, 4_000]]);
    expect(await read(vitals, SLOW_JOB)).toEqual([
      ['exports\ncleanup', 1, 4_000],
      ['exports\nprepare', 1, 1_001],
    ]);
    expect(await read(vitals, FAILED_JOB)).toEqual([]);
  });

  it('does not count a job that will be retried as failed, and measures its duration up to now', async () => {
    const { vitals, jobs } = open();
    jobs.failed(job(null));

    expect(await read(vitals, FAILED_JOB)).toEqual([]);
    expect(await read(vitals, JOB)).toEqual([]);
    expect(await read(vitals, SLOW_JOB)).toEqual([['exports\nprepare', 1, 5_000]]);
  });

  it('counts a job that used up its attempts as failed; does not record it as slow if it ended quickly', async () => {
    const { vitals, jobs } = open();
    jobs.failed(job(30));

    expect(await read(vitals, FAILED_JOB)).toEqual([['exports', 1, 30]]);
    expect(await read(vitals, SLOW_JOB)).toEqual([]);
  });

  it('counts every failing attempt as an error, even when the job cannot be found', async () => {
    const { vitals, jobs } = open();
    const failure = () => new RangeError('kaynak yanıt vermedi');
    jobs.failed(job(null), failure());
    jobs.failed(job(30), failure());
    jobs.failed(undefined, failure());
    jobs.failed(job(30));

    expect(await read(vitals, ERROR)).toEqual([
      [expect.stringMatching(/^RangeError\ntest[\\/]recordJobs\.spec\.ts:\d+$/), 3, 0],
    ]);
    expect(await read(vitals, FAILED_JOB)).toEqual([['exports', 2, 30]]);
  });

  it('counts a job with an unknown start with zero duration and takes the threshold from the module option', async () => {
    vi.useFakeTimers({ now: STARTED });
    const vitals = new Vitals({ storage: memoryStorage(), slowAfterMs: 20 });
    const jobs = recordJobs(vitals);
    jobs.completed({ name: 'prepare', queueName: 'exports' });
    jobs.completed(job(20, 'cleanup'));
    jobs.completed(job(21));

    expect(await read(vitals, JOB)).toEqual([['exports', 3, 21]]);
    expect(await read(vitals, SLOW_JOB)).toEqual([['exports\nprepare', 1, 21]]);
  });

  it('does not pass a job that cannot be found or an error raised while measuring on to the worker', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { vitals, jobs } = open();
    vi.spyOn(vitals, 'record').mockImplementation(() => {
      throw new Error('beklenmeyen');
    });

    expect(() => jobs.failed(undefined)).not.toThrow();
    expect(() => jobs.completed(job(10))).not.toThrow();
    expect(() => jobs.completed(job(10))).not.toThrow();
    expect(warn).toHaveBeenCalledExactlyOnceWith('A job could not be measured: beklenmeyen');
  });
});
