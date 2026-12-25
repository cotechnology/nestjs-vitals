import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Vitals, type VitalsOptions } from './Vitals.js';
import { VITALS_OPTIONS } from './vitalsOptions.js';

const DEFAULT_FLUSH_EVERY_MS = 5_000;
const TRIM_EVERY_MS = 10 * 60_000;
const SHUTDOWN_LIMIT_MS = 3_000;

/** Stores what is in memory at intervals. The application is not affected while the database is down. */
@Injectable()
export class VitalsWriter
  implements OnApplicationBootstrap, BeforeApplicationShutdown, OnApplicationShutdown
{
  private readonly logger = new Logger('Vitals');
  private timer?: NodeJS.Timeout;
  private writing?: Promise<void>;
  private failing = false;
  private trimmedAt = 0;
  private stopped = false;

  public constructor(
    @Inject(Vitals) private readonly vitals: Vitals,
    @Inject(VITALS_OPTIONS) private readonly options: VitalsOptions,
  ) {}

  public onApplicationBootstrap(): void {
    if (this.options.enabled === false) {
      return;
    }

    this.timer = setInterval(() => void this.write(), this.options.flushEveryMs ?? DEFAULT_FLUSH_EVERY_MS);
    // A command with nothing else left to do should not stay open just for measuring.
    this.timer.unref();
  }

  /** The last measurements are stored before the database connection closes; with no answer, shutdown does not wait. */
  public async beforeApplicationShutdown(): Promise<void> {
    if (!this.timer) {
      return;
    }

    clearInterval(this.timer);
    this.timer = undefined;
    this.stopped = true;
    await this.writeWithinLimit();
  }

  /**
   * The HTTP server closes after the step above, so the requests that were still running finish only now. The database
   * connection may be closed by then; what could be stored has already been stored.
   */
  public async onApplicationShutdown(): Promise<void> {
    // A write still pending means the database does not answer; it was waited for once.
    if (this.stopped && !this.writing) {
      await this.writeWithinLimit();
    }
  }

  private async writeWithinLimit(): Promise<void> {
    await Promise.race([
      (async () => {
        // A write in progress does not include what was measured after it started.
        await this.writing;
        await this.write();
      })(),
      new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_LIMIT_MS).unref()),
    ]);
  }

  /** No new write starts while the previous one runs, so writes do not fill up the connections of a slow database. */
  private write(): Promise<void> {
    this.writing ??= this.flushAndTrim().finally(() => {
      this.writing = undefined;
    });

    return this.writing;
  }

  private async flushAndTrim(): Promise<void> {
    try {
      const dropped = await this.vitals.flush();

      if (dropped > 0) {
        this.logger.warn(`${dropped} measurements were dropped because the buffer was full`);
      }

      if (Date.now() - this.trimmedAt >= TRIM_EVERY_MS) {
        await this.vitals.trim();
        this.trimmedAt = Date.now();
      }

      if (this.failing) {
        this.failing = false;
        this.logger.log('Measurements are being stored again');
      }
    } catch (error) {
      // Logged once when the outage starts, not on every attempt during it.
      if (!this.failing) {
        this.failing = true;
        this.logger.warn(
          `Measurements are not being stored: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}
