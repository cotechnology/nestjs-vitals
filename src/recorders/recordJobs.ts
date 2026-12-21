import type { Vitals } from '../Vitals.js';
import { FAILED_JOB, JOB, SLOW_JOB } from './measurements.js';
import { recordError } from './recordError.js';
import { safely } from './safely.js';

/** The fields used from BullMQ's `Job`; the job's data (`data`) is deliberately not read. */
interface RunJob {
  readonly name: string;
  readonly queueName: string;
  /** The moment the worker picked the job up; renewed on every attempt. */
  readonly processedOn?: number;
  /** Set only when the job finishes or uses up all its attempts. */
  readonly finishedOn?: number;
}

/**
 * Hooks into a BullMQ worker's events: `worker.on('completed', jobs.completed).on('failed', jobs.failed)`.
 * Every failing attempt is also counted as an error.
 */
export function recordJobs(vitals: Vitals): {
  completed: (job: RunJob) => void;
  failed: (job: RunJob | undefined, error?: unknown) => void;
} {
  /** Returns the duration; the time spent waiting in the queue is not counted. */
  const measure = (job: RunJob): number => {
    const duration = Math.max(0, (job.finishedOn ?? Date.now()) - (job.processedOn ?? Date.now()));

    if (duration > vitals.slowAfterMs) {
      vitals.record(SLOW_JOB, `${job.queueName}\n${job.name}`, duration);
    }

    return duration;
  };

  return {
    completed: safely('A job', (job) => vitals.record(JOB, job.queueName, measure(job))),
    // If a job whose lock was lost cannot be found, BullMQ passes no job.
    failed: safely('A failed job', (job, error) => {
      // The error of a job that will be retried is an error too.
      if (error !== undefined) {
        recordError(vitals, error);
      }

      if (job) {
        const duration = measure(job);

        // A job that will be retried has not failed; if it was slow, that was still recorded above.
        if (job.finishedOn !== undefined) {
          vitals.record(FAILED_JOB, job.queueName, duration);
        }
      }
    }),
  };
}
