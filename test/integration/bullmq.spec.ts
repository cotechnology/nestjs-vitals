import { InjectQueue, BullModule, Processor, WorkerHost } from '@nestjs/bullmq';
import { type INestApplicationContext, Injectable, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { type Job, type JobsOptions, type Queue, UnrecoverableError } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { memoryStorage, recordJobs, summarize, Vitals, VitalsModule } from '../../src/index.js';

const REDIS = new URL(process.env.VITALS_TEST_REDIS_URL ?? 'redis://localhost:56379');
const connection = { host: REDIS.hostname, port: Number(REDIS.port || 6379) };
const SLOW_AFTER_MS = 60;
const SLOW_MS = 120;

@Processor('exports', { concurrency: 4 })
class ExportWorker extends WorkerHost {
  public async process(job: Job<{ secret: string }>): Promise<string> {
    switch (job.name) {
      case 'slow':
        await new Promise((resolve) => setTimeout(resolve, SLOW_MS));

        return 'done';
      case 'second-time':
        if (job.attemptsMade === 0) {
          throw new RangeError(`the first attempt fails: ${job.data.secret}`);
        }

        return 'done';
      case 'never':
        throw new TypeError(`always fails: ${job.data.secret}`);
      case 'hopeless':
        throw new UnrecoverableError('not worth trying again');
      default:
        return 'done';
    }
  }
}

@Injectable()
class Exports {
  public constructor(@InjectQueue('exports') public readonly queue: Queue) {}
}

describe('BullMQ with Redis', () => {
  let app: INestApplicationContext;
  let vitals: Vitals;
  let queue: Queue;

  beforeEach(async () => {
    // A prefix of its own: whatever else is on the server is neither seen nor deleted.
    const prefix = `nestjs-vitals-test-${randomUUID()}`;

    @Module({
      imports: [
        VitalsModule.forRoot({ storage: memoryStorage(), slowAfterMs: SLOW_AFTER_MS, flushEveryMs: 60_000 }),
        BullModule.forRoot({ connection, prefix }),
        BullModule.registerQueue({ name: 'exports' }),
      ],
      providers: [ExportWorker, Exports],
    })
    class AppModule {}

    app = await NestFactory.createApplicationContext(AppModule, { logger: false });
    vitals = app.get(Vitals);
    queue = app.get(Exports).queue;
    const jobs = recordJobs(vitals);
    app.get(ExportWorker).worker.on('completed', jobs.completed).on('failed', jobs.failed);
  });

  afterEach(async () => {
    await app.close();
  });

  const add = (name: string, options?: JobsOptions) => queue.add(name, { secret: 'secret' }, options);
  /** Adds the jobs and waits until none of them will be tried again. */
  const run = async (names: readonly string[], options?: JobsOptions) => {
    const { worker } = app.get(ExportWorker);
    const ended = new Promise<void>((resolve) => {
      let left = names.length;
      // Added after the recorder, so what is waited for has already been measured.
      const end = (job: Job | undefined) => {
        left -= job?.finishedOn === undefined ? 0 : 1;

        if (left === 0) {
          resolve();
        }
      };
      worker.on('completed', end).on('failed', end);
    });
    await Promise.all(names.map((name) => add(name, options)));
    await ended;
  };
  const read = async () => {
    await vitals.flush();

    return summarize(vitals, { window: '1h' });
  };

  it('counts finished jobs for their queue; only the slow one is listed, without its data', async () => {
    await run(['quick', 'quick', 'slow']);
    const summary = await read();

    expect(summary.queues).toMatchObject([{ name: 'exports', finished: 3, failed: 0 }]);
    expect(summary.slowJobs).toMatchObject([{ queue: 'exports', name: 'slow', count: 1 }]);
    expect(summary.slowJobs[0]?.longest).toBeGreaterThanOrEqual(SLOW_MS - 5);
    expect(summary.errors).toEqual([]);
    expect(JSON.stringify(summary)).not.toContain('secret');
  });

  it('does not count the time a job waited in the queue', async () => {
    await run(['quick'], { delay: SLOW_MS });

    expect((await read()).slowJobs).toEqual([]);
  });

  it('a job that succeeds when tried again has finished, not failed; the failing attempt is an error', async () => {
    await run(['second-time'], { attempts: 3 });
    const summary = await read();

    expect(summary.queues).toMatchObject([{ finished: 1, failed: 0 }]);
    expect(summary.errors).toMatchObject([{ name: 'RangeError', count: 1 }]);
    expect(summary.errors[0]?.location).toMatch(/^test\/integration\/bullmq\.spec\.ts:\d+$/);
    expect(JSON.stringify(summary)).not.toContain('secret');
  });

  it('counts a job that used up its attempts once, and each of its attempts as an error', async () => {
    await run(['never'], { attempts: 3 });
    const summary = await read();

    expect(summary.queues).toMatchObject([{ finished: 0, failed: 1 }]);
    expect(summary.errors).toMatchObject([{ name: 'TypeError', count: 3 }]);
  });

  it('counts a job that gave up before its attempts ran out as failed', async () => {
    await run(['hopeless'], { attempts: 5 });
    const summary = await read();

    expect(summary.queues).toMatchObject([{ finished: 0, failed: 1 }]);
    expect(summary.errors).toMatchObject([{ name: 'UnrecoverableError', count: 1 }]);
  });

  it('stores a job that was still running when the shutdown started', async () => {
    const active = new Promise((resolve) => app.get(ExportWorker).worker.once('active', resolve));
    await add('slow');
    await active;
    await app.close();
    // Read as it is, without `flush`: the shutdown must have stored it.
    const summary = await summarize(vitals, { window: '1h' });

    expect(summary.queues).toMatchObject([{ name: 'exports', finished: 1 }]);
    expect(summary.slowJobs).toMatchObject([{ name: 'slow', count: 1 }]);
  });
});
