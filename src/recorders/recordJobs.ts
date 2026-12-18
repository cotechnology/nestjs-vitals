import type { Vitals } from '../Vitals.js';
import { DEFAULT_SLOW_AFTER_MS, FAILED_JOB, JOB, SLOW_JOB } from './measurements.js';
import { safely } from './safely.js';

export interface JobRecorderOptions {
  /** Bundan uzun süren iş yavaş sayılır. */
  readonly slowAfterMs?: number;
}

/** BullMQ'nun `Job`'ından kullanılan alanlar; işin verisi (`data`) bilerek okunmaz. */
interface RunJob {
  readonly name: string;
  readonly queueName: string;
  /** İşçinin işi aldığı an; her denemede yenilenir. */
  readonly processedOn?: number;
  /** Yalnız iş bitince ya da bütün denemeleri tükenince dolar. */
  readonly finishedOn?: number;
}

/** BullMQ işçisinin olaylarına bağlanır: `worker.on('completed', jobs.completed).on('failed', jobs.failed)`. */
export function recordJobs(
  vitals: Vitals,
  { slowAfterMs = DEFAULT_SLOW_AFTER_MS }: JobRecorderOptions = {},
): { completed: (job: RunJob) => void; failed: (job: RunJob | undefined) => void } {
  /** Süreyi döner; kuyrukta beklediği süre sayılmaz. */
  const measure = (job: RunJob): number => {
    const duration = Math.max(0, (job.finishedOn ?? Date.now()) - (job.processedOn ?? Date.now()));

    if (duration > slowAfterMs) {
      vitals.record(SLOW_JOB, `${job.queueName}\n${job.name}`, duration);
    }

    return duration;
  };

  return {
    completed: safely('A job', (job) => vitals.record(JOB, job.queueName, measure(job))),
    // Kilidi kaybedilen iş bulunamazsa BullMQ işi boş verir.
    failed: safely('A failed job', (job) => {
      if (job) {
        const duration = measure(job);

        // Yeniden denenecek iş başarısız değildir; yavaşsa yukarıda yine yazıldı.
        if (job.finishedOn !== undefined) {
          vitals.record(FAILED_JOB, job.queueName, duration);
        }
      }
    }),
  };
}
