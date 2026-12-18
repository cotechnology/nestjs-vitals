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

  it('biten işi kuyruğuna sayar; yalnız 1 saniyeyi aşanı yavaş yazar', async () => {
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

  it('yeniden denenecek işi başarısız saymaz, süresini bugüne kadar ölçer', async () => {
    const { vitals, jobs } = open();
    jobs.failed(job(null));

    expect(await read(vitals, FAILED_JOB)).toEqual([]);
    expect(await read(vitals, JOB)).toEqual([]);
    expect(await read(vitals, SLOW_JOB)).toEqual([['exports\nprepare', 1, 5_000]]);
  });

  it('denemeleri tükenen işi başarısız sayar; hızlı bittiyse yavaş yazmaz', async () => {
    const { vitals, jobs } = open();
    jobs.failed(job(30));

    expect(await read(vitals, FAILED_JOB)).toEqual([['exports', 1, 30]]);
    expect(await read(vitals, SLOW_JOB)).toEqual([]);
  });

  it('hata veren her denemeyi hatalara sayar; iş bulunamasa da', async () => {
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

  it('başlangıcı bilinmeyen işi sıfır süreyle sayar, eşiği kendi ayarından alır', async () => {
    vi.useFakeTimers({ now: STARTED });
    const vitals = new Vitals({ storage: memoryStorage() });
    const jobs = recordJobs(vitals, { slowAfterMs: 20 });
    jobs.completed({ name: 'prepare', queueName: 'exports' });
    jobs.completed(job(21));

    expect(await read(vitals, JOB)).toEqual([['exports', 2, 21]]);
    expect(await read(vitals, SLOW_JOB)).toEqual([['exports\nprepare', 1, 21]]);
  });

  it('bulunamayan işi ve ölçerken çıkan hatayı işçiye yansıtmaz', async () => {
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
