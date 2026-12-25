import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { OnApplicationBootstrap } from '@nestjs/common';
import type { Job } from 'bullmq';
import { recordJobs, Vitals } from 'nestjs-vitals';
import { setTimeout as wait } from 'node:timers/promises';

@Processor('reports', { concurrency: 5 })
export class ReportWorker extends WorkerHost implements OnApplicationBootstrap {
  public constructor(private readonly vitals: Vitals) {
    super();
  }

  /** The worker is created while the modules start; it cannot be reached earlier. */
  public onApplicationBootstrap(): void {
    const { completed, failed } = recordJobs(this.vitals);
    this.worker.on('completed', completed).on('failed', failed);
  }

  public async process(job: Job): Promise<void> {
    if (job.name === 'monthly') {
      await wait(600);
    }

    if (job.name === 'impossible' || (job.name === 'unstable' && job.attemptsMade === 0)) {
      throw new RangeError(`The report ${job.name} could not be prepared`);
    }
  }
}
