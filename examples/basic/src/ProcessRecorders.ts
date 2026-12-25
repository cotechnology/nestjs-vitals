import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { recordEventLoop, recordOutgoing, recordQueries, Vitals } from 'nestjs-vitals';
import { DataSource } from 'typeorm';

/** The recorders that belong to the process, not to a request or a job. */
@Injectable()
export class ProcessRecorders implements OnModuleDestroy {
  private readonly stops: readonly (() => void)[];

  public constructor(vitals: Vitals, dataSource: DataSource) {
    dataSource.subscribers.push(recordQueries(vitals));
    this.stops = [
      recordEventLoop(vitals, { name: 'api' }),
      recordOutgoing(vitals, {
        ignore: [/\/health$/],
        // Currency codes are few, but this is how a part only your application knows about is masked.
        normalizePath: (path) => path.replace(/\/rates\/[^/]+/, '/rates/:currency'),
      }),
    ];
  }

  public onModuleDestroy(): void {
    for (const stop of this.stops) {
      stop();
    }
  }
}
